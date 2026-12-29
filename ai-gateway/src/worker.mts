import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { Database, Json } from "../../src/shared/api/database.types.ts";
import {
  gatewayRoot,
  loadConfig,
  workerPassword,
  type GatewayConfig,
} from "./config.mts";
import {
  HermesRuntime,
  contextSchema,
  projectSnapshotSchema,
  runtimeConfigSchema,
  type AgentContext,
} from "./hermes.mts";
import { validateBriefingDraft } from "./briefing-validation.mts";
import { CloudError, readCloudResponse } from "./cloud-response.mts";
import { searchWeb } from "./search.mts";
import { withSnapshotChecks } from "./actions.mts";
import { readToolRequest, type HouseholdReader } from "./read-tool.mts";
const jobSchema = z.object({
  id: z.uuid(),
  familyId: z.uuid(),
  leaseToken: z.uuid(),
  configVersion: z.number(),
  memoryVersion: z.number(),
  kind: z.enum(["chat", "summary"]),
  hermesRunId: z.string().nullable(),
});
const briefingCopySchema = z.strictObject({
  push: z.string().max(108),
  opening: z.string().max(1200),
  pushFacts: z.array(z.number().int().positive()).max(15),
  openingFacts: z.array(z.number().int().positive()).max(15),
});
const briefingJobSchema = z
  .object({
    id: z.string().regex(/^\d+$/),
    lease: z.uuid(),
    due: z.iso.datetime({ offset: true }),
    model: z.strictObject({
      sample: z
        .array(
          z.strictObject({
            area: z.enum(["event", "todo", "due", "cart", "stock"]),
            count: z.number().int().nonnegative(),
            items: z
              .array(
                z.strictObject({
                  area: z.enum(["event", "todo", "due", "cart", "stock"]),
                  title: z.string(),
                  start: z.number().nullable().optional(),
                  end: z.number().nullable().optional(),
                  lowStock: z.boolean().optional(),
                }),
              )
              .max(3),
          }),
        )
        .length(5),
      limit: z.union([z.literal(38), z.literal(54), z.literal(48)]),
      required: z.strictObject({
        push: z.array(z.number().int().positive()),
        opening: z.array(z.number().int().positive()),
      }),
    }),
  })
  .nullable();

const shutdown = new AbortController();
let state = "starting";
let activeJob: string | null = null;
let lastError: string | null = null;
const readToolToken = randomBytes(32).toString("hex");
let householdReader: HouseholdReader | null = null;
const log = (
  event: string,
  code?: string,
  diagnostic?: { message?: string; field?: string },
) =>
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), event, jobId: activeJob, code, ...diagnostic })}\n`,
  );
const logBriefing = (event: string, code: string) =>
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), event, code })}\n`,
  );
const server = createServer((request, response) => {
  if (request.url === "/hermes/read") {
    void readToolRequest(request, response, readToolToken, householdReader);
    return;
  }
  if (request.method !== "GET" || request.url !== "/health") {
    response.writeHead(404).end();
    return;
  }
  response
    .writeHead(state === "ready" || state === "running" ? 200 : 503, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    })
    .end(JSON.stringify({ state, jobId: activeJob, code: lastError }));
});
const listening = new Promise<boolean>((resolve) => {
  server.once("error", () => {
    log("startup_failed", "health_port_unavailable");
    shutdown.abort();
    process.exitCode = 1;
    resolve(false);
  });
  server.listen(8644, "127.0.0.1", () => {
    log("listening");
    resolve(true);
  });
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => shutdown.abort());
async function agentRpc(
  client: SupabaseClient<Database>,
  operation: string,
  input: Json = {},
) {
  const result = await client.rpc("agent_command", { operation, input });
  if (result.error) {
    const allowed = [
      "lease_lost",
      "attachment_expired",
      "forbidden",
      "confirmation_required",
      "invalid_inventory",
    ];
    throw new Error(
      allowed.includes(result.error.message)
        ? result.error.message
        : "cloud_unavailable",
    );
  }
  return result.data;
}
async function runConnected(config: GatewayConfig) {
  const client = createClient<Database>(
    config.supabaseUrl,
    config.supabaseAnonKey,
    {
      auth: { persistSession: false, autoRefreshToken: true },
      global: {
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            signal: AbortSignal.any([
              shutdown.signal,
              AbortSignal.timeout(15000),
            ]),
          }),
      },
    },
  );
  const password = await workerPassword(config);
  const authenticated = await client.auth.signInWithPassword({
    email: config.workerEmail,
    password,
  });
  if (authenticated.error || !authenticated.data.user)
    throw new Error("worker_auth_failed");
  const workerId = authenticated.data.user.id;
  const hermes = new HermesRuntime(config);
  const briefingRuntime = new HermesRuntime(
    {
      ...config,
      hermesProfile: join(dirname(config.hermesProfile), "kimjipsa-briefing"),
      hermesPort: config.hermesPort + 4,
    },
    true,
  );
  let briefingTask: Promise<void> | undefined;
  let briefingRun: AbortController | undefined;
  let processing = false;
  let rerun = false;
  const rpc = (operation: string, input: Json = {}) =>
    agentRpc(client, operation, input);
  async function cloud(path: string, body?: unknown) {
    const {
      data: { session },
    } = await client.auth.getSession();
    if (!session) throw new Error("worker_auth_failed");
    const response = await fetch(new URL(path, config.appUrl), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        Origin: new URL(config.appUrl).origin,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(30000)]),
      redirect: "error",
    });
    return readCloudResponse(response);
  }
  async function cloudConfig() {
    const result = runtimeConfigSchema.safeParse(
      await cloud("/api/agent/config"),
    );
    if (!result.success) throw new Error("gateway_migration_required");
    return result.data;
  }
  const readHousehold: HouseholdReader = (input) =>
    cloud("/api/agent/read", input);
  householdReader = readHousehold;
  async function writeBriefing() {
    if (activeJob || shutdown.signal.aborted) return false;
    const { data, error } = await client.rpc("morning_briefing_command", {
      operation: "claim",
    });
    if (error && ["PGRST202", "42883"].includes(error.code)) return false;
    if (error) throw new Error("cloud_unavailable");
    const job = briefingJobSchema.parse(data);
    if (!job) return false;
    const count = job.model.sample.reduce((sum, area) => sum + area.count, 0);
    if (job.model.limit !== (count === 0 ? 38 : count <= 5 ? 54 : 48)) {
      logBriefing("briefing_rejected", "invalid_budget");
      return true;
    }
    try {
      const remaining = Date.parse(job.due) - Date.now();
      if (remaining <= 0 || activeJob) return true;
      briefingRun = new AbortController();
      const signal = AbortSignal.any([
        shutdown.signal,
        briefingRun.signal,
        AbortSignal.timeout(Math.min(remaining, 30000)),
      ]);
      const parsed = briefingCopySchema.safeParse(
        await briefingRuntime.writeMorningBriefing(job.id, job.model, signal),
      );
      signal.throwIfAborted();
      if (!parsed.success) {
        logBriefing("briefing_rejected", "shape");
        return true;
      }
      const reason = validateBriefingDraft(job.model, parsed.data);
      if (reason && reason !== "unverified_title") {
        logBriefing("briefing_rejected", reason);
        return true;
      }
      if (reason) logBriefing("briefing_unverified", reason);
      const completed = await client.rpc("morning_briefing_command", {
        operation: "complete",
        input: { id: job.id, lease: job.lease, result: parsed.data },
      });
      if (completed.error || completed.data !== true)
        logBriefing("briefing_rejected", "storage_or_deadline");
    } catch {
      log(
        "briefing_rejected",
        briefingRun?.signal.aborted ? "chat_preempted" : "model_or_deadline",
      );
    } finally {
      briefingRun = undefined;
      await briefingRuntime.finish();
    }
    return true;
  }
  async function drain() {
    if (processing) {
      rerun = true;
      return;
    }
    processing = true;
    try {
      do {
        rerun = false;
        shutdown.signal.throwIfAborted();
        const runtime = await cloudConfig();
        const categoryJob = z
          .object({
            id: z.uuid(),
            leaseToken: z.uuid(),
            name: z.string().max(100),
            categories: z.array(z.string().max(30)),
          })
          .nullable()
          .parse(
            await cloud("/api/agent/cart-category", { operation: "claim" }),
          );
        if (categoryJob) {
          const lease = {
            id: categoryJob.id,
            leaseToken: categoryJob.leaseToken,
          };
          try {
            const category = await hermes.recommendCategory(
              categoryJob.id,
              categoryJob.name,
              categoryJob.categories,
              AbortSignal.any([shutdown.signal, AbortSignal.timeout(75000)]),
            );
            await cloud("/api/agent/cart-category", {
              ...lease,
              operation: category === null ? "fail" : "complete",
              category: category ?? undefined,
            });
          } catch {
            await cloud("/api/agent/cart-category", {
              ...lease,
              operation: "fail",
            }).catch(() => {});
          } finally {
            await hermes.finish();
          }
          rerun = true;
          continue;
        }
        await hermes.ready(shutdown.signal);
        const raw = await rpc("claim");
        if (raw === null) {
          state = "ready";
          lastError = null;
          break;
        }
        const job = jobSchema.parse(raw);
        activeJob = job.id;
        briefingRun?.abort();
        state = "running";
        log("job_started");
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, shutdown.signal]);
        const input = { jobId: job.id, leaseToken: job.leaseToken };
        let heartbeatBusy = false;
        let admitted = false;
        const heartbeat = setInterval(() => {
          if (heartbeatBusy) return;
          heartbeatBusy = true;
          void rpc("heartbeat", input)
            .catch(() => controller.abort())
            .finally(() => {
              heartbeatBusy = false;
            });
        }, 20000);
        try {
          if (runtime.version !== job.configVersion)
            throw new Error("configuration_changed");
          let context: AgentContext = contextSchema.parse(
            await cloud("/api/agent/context", input),
          );
          const images: Array<{ mimeType: string; base64: string }> = [];
          for (const attachment of context.attachments) {
            signal.throwIfAborted();
            const photo = await client.storage
              .from("chat-attachments")
              .download(attachment.path);
            if (photo.error || !photo.data || photo.data.size > 1048576)
              throw new Error("attachment_expired");
            images.push({
              mimeType: attachment.mime_type,
              base64: Buffer.from(await photo.data.arrayBuffer()).toString(
                "base64",
              ),
            });
          }
          let result = await hermes.run(
            job.id,
            runtime,
            context,
            images,
            signal,
            async (id) => {
              admitted = true;
              await rpc("heartbeat", { ...input, hermesRunId: id });
            },
          );
          if (result.kind === "calendar") {
            if (!result.range || context.kind !== "chat")
              throw new Error("invalid_response");
            context = contextSchema.parse(
              await cloud("/api/agent/context", {
                ...input,
                range: result.range,
              }),
            );
            result = await hermes.run(
              `${job.id}-calendar`,
              runtime,
              context,
              images,
              signal,
              async (id) => {
                await rpc("heartbeat", { ...input, hermesRunId: id });
              },
            );
          }
          for (let read = 0; result.kind === "projects" && read < 3; read++) {
            if (context.kind !== "chat" || images.length)
              throw new Error("invalid_response");
            const snapshot = projectSnapshotSchema.parse(
              await readHousehold({
                resource: "projects",
                projectId: result.projectId,
              }),
            );
            context = {
              ...context,
              projectSnapshots: [...(context.projectSnapshots ?? []), snapshot],
            };
            signal.throwIfAborted();
            result = await hermes.run(
              `${job.id}-projects-${read}`,
              runtime,
              context,
              [],
              signal,
              async (id) => {
                await rpc("heartbeat", { ...input, hermesRunId: id });
              },
            );
          }
          if (result.kind === "search") {
            if (context.kind !== "chat" || images.length)
              throw new Error("invalid_response");
            const sources = await searchWeb(
              config,
              result.query,
              context.message.text,
              signal,
            );
            result = await hermes.run(
              `${job.id}-search`,
              runtime,
              context,
              [],
              signal,
              async (id) => {
                await rpc("heartbeat", { ...input, hermesRunId: id });
              },
              sources,
            );
            if (result.kind !== "reply") throw new Error("invalid_response");
            result = {
              ...result,
              actions: [],
              items: [],
              memories: [],
              sources: sources.map(({ title, url }) => ({ title, url })),
            };
          } else result.sources = [];
          if (["calendar", "projects", "search"].includes(result.kind))
            throw new Error("invalid_response");
          result.actions = withSnapshotChecks(result.actions, context);
          signal.throwIfAborted();
          if (images.length && ["add", "actions"].includes(result.kind))
            throw new Error("confirmation_required");
          if (
            context.kind === "chat" &&
            images.length === 0 &&
            result.actions.length > 0 &&
            ["actions", "add", "proposal"].includes(result.kind)
          )
            result.kind = "action_proposal";
          await cloud("/api/agent/complete", { ...input, ...result });
          log("job_completed");
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "execution_unknown";
          const known = [
            "gateway_auth_required",
            "ai_quota_exceeded",
            "invalid_response",
            "attachment_expired",
            "model_unavailable",
            "invalid_inventory",
            "confirmation_required",
            "configuration_changed",
            "state_conflict",
            "event_forbidden",
            "private_chat_required",
            "cart_unit_mismatch",
            "cart_duplicate",
            "web_search_unavailable",
            "invalid_inventory",
            "invalid_cart",
            "invalid_event",
            "event_not_found",
            "project_not_found",
            "invalid_project",
            "validation_failed",
            "confirmation_required",
            "forbidden",
          ];
          const code = known.includes(message)
            ? message
            : admitted || signal.aborted
              ? "execution_unknown"
              : "hermes_unavailable";
          await rpc("fail", { ...input, code }).catch(() => {});
          lastError = code;
          log(
            "job_stopped",
            code,
            error instanceof CloudError
              ? {
                  message: error.detail,
                  field: error.field,
                }
              : undefined,
          );
        } finally {
          clearInterval(heartbeat);
          await hermes.finish();
          activeJob = null;
        }
        rerun = true;
      } while (rerun && !shutdown.signal.aborted);
    } catch (error) {
      state = "disconnected";
      const code = error instanceof Error ? error.message : "";
      lastError = [
        "worker_auth_failed",
        "worker_config_failed",
        "gateway_migration_required",
        "local_model_configuration_failed",
        "hermes_start_failed",
        "hermes_tools_enabled",
        "hermes_tool_policy_unknown",
        "forbidden",
        "cloud_unavailable",
      ].includes(code)
        ? code
        : "cloud_unavailable";
      log("connection_unavailable", lastError);
    } finally {
      processing = false;
    }
  }
  function drainBriefings() {
    if (briefingTask || shutdown.signal.aborted || config.hermesPort > 65531)
      return;
    briefingTask = (async () => {
      while (
        !shutdown.signal.aborted &&
        !activeJob &&
        (await writeBriefing())
      ) {
        /* drain available briefings */
      }
    })()
      .catch(() => {
        logBriefing("briefing_unavailable", "claim_or_cleanup");
      })
      .finally(() => {
        briefingTask = undefined;
      });
  }
  function wake() {
    void drain();
    drainBriefings();
  }
  const channel = client
    .channel(`worker:${workerId}:jobs`, { config: { private: true } })
    .on("broadcast", { event: "*" }, wake)
    .subscribe((status) => {
      if (status === "SUBSCRIBED") wake();
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT")
        state = "disconnected";
    });
  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((_event, session) => {
    if (session) void client.realtime.setAuth(session.access_token);
  });
  // Correct missed notifications after reconnect/completion; one low-frequency safety sweep.
  const reconcile = setInterval(wake, 60000);
  try {
    await delay(2147483647, undefined, { signal: shutdown.signal });
  } finally {
    householdReader = null;
    clearInterval(reconcile);
    subscription.unsubscribe();
    await client.removeChannel(channel);
    client.auth.stopAutoRefresh();
    while (processing) await delay(50);
    await Promise.all([hermes.stop(), briefingTask]);
  }
}
const bound = await listening;
await mkdir(`${gatewayRoot}.runtime`, { recursive: true, mode: 0o700 });
if (bound)
  await writeFile(`${gatewayRoot}.runtime/read-tool-token`, readToolToken, {
    mode: 0o600,
  });
if (bound)
  await writeFile(`${gatewayRoot}.runtime/worker.pid`, String(process.pid), {
    mode: 0o600,
  });
try {
  while (!shutdown.signal.aborted) {
    try {
      const config = await loadConfig();
      await runConnected(config);
    } catch (error) {
      if (shutdown.signal.aborted) break;
      state = "waiting_configuration";
      const code =
        error instanceof Error &&
        ["worker_credential_missing", "worker_auth_failed"].includes(
          error.message,
        )
          ? error.message
          : "configuration_required";
      if (lastError !== code) {
        lastError = code;
        log("configuration_required", code);
      }
      await delay(30000, undefined, { signal: shutdown.signal }).catch(
        () => {},
      );
    }
  }
} finally {
  server.close();
  log("stopped");
}
