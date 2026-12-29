// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ rpc: state.rpc }),
}));
vi.mock("@/shared/server", () => ({
  throwDatabaseError: (error: unknown) => {
    if (error) throw error;
  },
}));
vi.mock("./web-push.server", () => ({
  vapidConfigured: () => true,
  sendWebPush: state.send,
}));
import {
  dispatchPendingPush,
  runScheduledNotifications,
} from "./worker.server";
beforeEach(() => {
  state.rpc.mockReset();
  state.send.mockReset();
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
});
afterEach(() => vi.unstubAllEnvs());
it("CAL-09/11 이미 선점한 알림을 반복 발송하지 않고 만료 구독을 삭제한다", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const subscription = {
    endpoint: "https://web.push.apple.com/test",
    keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
  };
  const claimed = {
    id,
    user_id: id,
    family_id: id,
    kind: "event_reminder",
    payload: { eventId: id },
    read_at: null,
    created_at: "2026-10-22T04:30:00Z",
    subscriptions: [subscription],
  };
  state.rpc
    .mockResolvedValueOnce({ data: [claimed], error: null })
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: [], error: null });
  state.send.mockResolvedValue("expired");
  await dispatchPendingPush();
  await dispatchPendingPush();
  expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.rpc).toHaveBeenCalledWith(
    "notification_worker",
    expect.objectContaining({
      operation: "delete_subscription",
      input: { userId: id, endpoint: subscription.endpoint },
    }),
  );
});
it("CAL-09/11 일시 실패한 기기만 선점을 풀고 다음 호출에서 재시도한다", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const sent = {
    endpoint: "https://web.push.apple.com/sent",
    keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
  };
  const retry = { ...sent, endpoint: "https://web.push.apple.com/retry" };
  const entry = {
    id,
    user_id: id,
    family_id: id,
    kind: "event_reminder",
    payload: { eventId: id },
    read_at: null,
    created_at: "2026-10-22T04:30:00Z",
  };
  state.rpc
    .mockResolvedValueOnce({
      data: [{ ...entry, subscriptions: [sent, retry] }],
      error: null,
    })
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({
      data: [{ ...entry, subscriptions: [retry] }],
      error: null,
    });
  state.send
    .mockResolvedValueOnce("sent")
    .mockResolvedValueOnce("retry")
    .mockResolvedValueOnce("sent");
  await dispatchPendingPush();
  await dispatchPendingPush();
  const releases = state.rpc.mock.calls.filter(
    ([, args]) => args.operation === "release_push",
  );
  expect(releases).toHaveLength(1);
  expect(releases[0]?.[1].input).toEqual({
    notificationId: id,
    endpoint: retry.endpoint,
  });
  expect(
    state.send.mock.calls.map(([subscription]) => subscription.endpoint),
  ).toEqual([sent.endpoint, retry.endpoint, retry.endpoint]);
  expect(
    state.rpc.mock.calls.some(
      ([, args]) => args.operation === "delete_subscription",
    ),
  ).toBe(false);
});

it("브리핑은 잠금화면 요약만 보내고 전송 결과가 불명확한 기기로 재발송하지 않아요", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const subscription = {
    endpoint: "https://web.push.apple.com/test",
    keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
  };
  state.rpc.mockResolvedValueOnce({
    data: [
      {
        id,
        user_id: id,
        family_id: id,
        kind: "morning_summary",
        read_at: null,
        created_at: "2026-12-29T01:00:00Z",
        subscriptions: [subscription],
        payload: {
          briefing: {
            push: "오늘은 조금 여유 있는 하루예요.",
            opening: "본문",
            paragraphs: [],
            source: "rules",
          },
          personal: ["본인만 보는 개인 일정"],
        },
      },
    ],
    error: null,
  });
  state.send.mockResolvedValue("retry");
  await dispatchPendingPush();
  expect(state.send).toHaveBeenCalledWith(subscription, {
    id,
    title: "오늘의 브리핑",
    body: "오늘은 조금 여유 있는 하루예요.",
    url: "/?notifications=open",
  });
  expect(state.rpc).toHaveBeenCalledTimes(1);
});

it.each(["malformed", "failed"])(
  "브리핑 데이터가 %s여도 일정·마감·푸시를 처리해요",
  async (failure) => {
    const id = "11111111-1111-4111-8111-111111111111";
    const operations: string[] = [];
    state.rpc.mockImplementation(
      (_rpc: string, { operation }: { operation: string }) => {
        operations.push(operation);
        if (operation === "snapshot")
          return Promise.resolve({
            data: {
              briefingVersion: 2,
              now: "2026-12-29T01:00:00Z",
              users: [{ id, familyId: id, morningTime: "10:00" }],
              events: [
                {
                  id,
                  familyId: id,
                  kind: "event",
                  ownerId: id,
                  visibility: "shared",
                  startDate: "2026-12-29",
                  endDate: "2026-12-29",
                  startTime: "10:30",
                  isAllDay: false,
                  remindBefore: 30,
                  title: "시험 일정",
                },
              ],
              deadlines: [
                {
                  id,
                  familyId: id,
                  projectId: id,
                  kind: "task",
                  date: "2026-12-30",
                  assigneeKind: "together",
                  assigneeId: null,
                },
              ],
            },
            error: null,
          });
        if (operation === "briefing_data")
          return {
            abortSignal: () =>
              Promise.resolve(
                failure === "malformed"
                  ? { data: [{}], error: null }
                  : { error: new Error("timeout") },
              ),
          };
        if (operation === "briefing_fallback")
          return {
            abortSignal: () => Promise.resolve({ data: 1, error: null }),
          };
        return Promise.resolve({ data: [], error: null });
      },
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runScheduledNotifications((snapshot) => snapshot)).toEqual({
        scheduled: 3,
      });
      expect(operations).toEqual([
        "snapshot",
        "schedule",
        "schedule",
        "claim_push",
        "briefing_data",
        "briefing_fallback",
        "claim_briefing_push",
      ]);
    } finally {
      log.mockRestore();
    }
  },
);
