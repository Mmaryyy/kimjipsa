import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database, Json } from "@/shared/api";
import { getSupabaseConfig, notificationsPath } from "@/shared/config";
import { throwDatabaseError } from "@/shared/server";
import { notificationSchema } from "../model/notification.schema";
import { pushSubscriptionSchema } from "../model/push-subscription.schema";
import {
  type ScheduleSnapshot,
  type ScheduledNotification,
  scheduleSnapshotSchema,
  scheduledNotifications,
  scheduleLookbackMs,
} from "../lib/schedule.utils";
import {
  notificationMessage,
  notificationTarget,
} from "../lib/notification.utils";
import {
  briefingDataSchema,
  morningBriefings,
} from "../lib/morning-briefing.utils";
import { sendWebPush, vapidConfigured } from "./web-push.server";

function workerClient() {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("예약 알림 설정이 필요해요.");
  const { url, key } = getSupabaseConfig();
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return async (operation: string, input: Json = {}, signal?: AbortSignal) => {
    const request = client.rpc("notification_worker", {
      worker_secret: secret,
      operation,
      input,
    });
    const { data, error } = await (signal
      ? request.abortSignal(signal)
      : request);
    throwDatabaseError(error);
    return data;
  };
}
export async function dispatchPendingPush(
  scope: "all" | "briefing" | "project" = "all",
) {
  if (!vapidConfigured()) return;
  const rpc = workerClient();
  const claimed = z
    .array(z.unknown())
    .parse(await rpc(scope === "all" ? "claim_push" : `claim_${scope}_push`));
  const entrySchema = notificationSchema.extend({
    subscriptions: z.array(pushSubscriptionSchema),
  });
  const entries = claimed.flatMap((row) => {
    const parsed = entrySchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  await Promise.all(
    entries.map(async (entry) => {
      const url = notificationTarget(entry) ?? notificationsPath;
      const body = notificationMessage(entry);
      await Promise.all(
        entry.subscriptions.map(async (subscription) => {
          const result = await sendWebPush(subscription, {
            id: entry.id,
            body,
            ...(entry.payload.briefing && { title: "오늘의 브리핑" }),
            url,
          });
          if (result === "expired")
            await rpc("delete_subscription", {
              userId: entry.user_id,
              endpoint: subscription.endpoint,
            });
          else if (result === "retry" && !entry.payload.briefing)
            await rpc("release_push", {
              notificationId: entry.id,
              endpoint: subscription.endpoint,
            });
        }),
      );
    }),
  );
}
export async function runScheduledNotifications(
  normalize: (snapshot: ScheduleSnapshot) => ScheduleSnapshot,
) {
  const rpc = workerClient();
  const snapshot = scheduleSnapshotSchema.parse(await rpc("snapshot"));
  const current = normalize(snapshot);
  const previous = normalize({
    ...snapshot,
    now: new Date(Date.parse(snapshot.now) - scheduleLookbackMs).toISOString(),
  });
  // Keep both annual occurrences when the recovery window crosses KST midnight.
  const events = new Map(
    [...previous.events, ...current.events].map((event) => [
      `${event.id}:${event.originalDate ?? event.startDate}`,
      event,
    ]),
  );
  const candidates = scheduledNotifications({
    ...current,
    events: [...events.values()],
  });
  const projectReminders: ScheduledNotification[] = [];
  for (const candidate of candidates) {
    if (current.briefingVersion && candidate.kind.startsWith("project_"))
      projectReminders.push(candidate);
    else await rpc("schedule", candidate);
  }
  try {
    await dispatchPendingPush();
  } catch {
    console.error("notification_push_dispatch_failed");
  }
  let published = 0;
  if (current.briefingVersion) {
    let briefings: ReturnType<typeof morningBriefings> | undefined;
    try {
      const briefingData = briefingDataSchema.parse(
        await rpc("briefing_data", {}, AbortSignal.timeout(3000)),
      );
      briefings = morningBriefings({ ...current, briefingData });
      if (briefings.publish.length)
        published = z
          .number()
          .parse(
            await rpc(
              "briefing_publish",
              briefings.publish,
              AbortSignal.timeout(3000),
            ),
          );
    } catch {
      console.error("morning_briefing_primary_failed");
      try {
        published = z
          .number()
          .parse(await rpc("briefing_fallback", {}, AbortSignal.timeout(3000)));
      } catch {
        console.error("morning_briefing_fallback_failed");
      }
    }
    try {
      if (published) await dispatchPendingPush("briefing");
      if (briefings)
        await rpc(
          "briefing_prepare",
          briefings.prepare,
          AbortSignal.timeout(3000),
        );
    } catch {
      console.error("morning_briefing_dispatch_or_prepare_failed");
    }
  }
  let scheduledProjects = 0;
  for (const candidate of projectReminders) {
    const inserted = await rpc("schedule", candidate);
    if (typeof inserted === "string") scheduledProjects++;
  }
  if (scheduledProjects) await dispatchPendingPush("project");
  return {
    scheduled:
      candidates.length -
      projectReminders.length +
      scheduledProjects +
      published,
  };
}
