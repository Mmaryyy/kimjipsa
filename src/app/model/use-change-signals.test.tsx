import { act, cleanup, renderHook } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChangeSignals } from "./use-change-signals";
import {
  PendingChangeQueries,
  useInvalidateAfterChange,
} from "@/shared/api/change-signals";

type Status = "SUBSCRIBED" | "TIMED_OUT" | "CLOSED" | "CHANNEL_ERROR";
type AuthListener = (event: string, value: typeof session | null) => void;

const session = { user: { id: "user" }, access_token: "token" };
const supabase = vi.hoisted(() => ({
  channel: vi.fn(),
  removeChannel: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  setAuth: vi.fn(),
}));

vi.mock("@/shared/api", () => ({
  createBrowserSupabaseClient: () => ({
    channel: supabase.channel,
    removeChannel: supabase.removeChannel,
    auth: { onAuthStateChange: supabase.onAuthStateChange },
    realtime: { setAuth: supabase.setAuth },
  }),
}));

function channel() {
  let receive: (message: { payload: { topic: string } }) => void;
  let onStatus: (status: Status) => void;
  return {
    on: vi.fn(function on(
      this: unknown,
      _type: string,
      _filter: { event: string },
      handler: typeof receive,
    ) {
      receive = handler;
      return this;
    }),
    subscribe: vi.fn((handler: typeof onStatus) => {
      onStatus = handler;
    }),
    signal: (topic: string) => receive({ payload: { topic } }),
    status: (status: Status) => onStatus(status),
  };
}

async function elapse(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    ({ familyId }: { familyId?: string }) => useChangeSignals(familyId, "user"),
    { wrapper, initialProps: { familyId: "family" as string | undefined } },
  );
  const { result: invalidator } = renderHook(useInvalidateAfterChange, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <PendingChangeQueries.Provider
          value={hook.result.current.pendingAccess}
        >
          {children}
        </PendingChangeQueries.Provider>
      </QueryClientProvider>
    ),
  });
  const invalidateAfterChange = (
    ...args: Parameters<typeof invalidator.current>
  ) => invalidator.current(...args);
  const auth = supabase.onAuthStateChange.mock.calls[0][0] as AuthListener;
  act(() => auth("INITIAL_SESSION", session));
  await elapse(0);
  const family = supabase.channel.mock.results[0].value as ReturnType<
    typeof channel
  >;
  const user = supabase.channel.mock.results[1].value as ReturnType<
    typeof channel
  >;
  const refetched = () =>
    invalidate.mock.calls
      .map(([filter]) => filter)
      .filter((filter) => filter?.refetchType !== "none")
      .map((filter) => filter?.queryKey?.[0]);
  return {
    auth,
    client,
    invalidateAfterChange,
    family,
    user,
    refetched,
    invalidate,
    ...hook,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  supabase.channel.mockImplementation(channel);
  supabase.removeChannel.mockResolvedValue("ok");
  supabase.setAuth.mockResolvedValue(undefined);
  supabase.onAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: supabase.unsubscribe } },
  });
});

afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ADR-0024 RT2 CAL-04/18, SCN-CAL-2/11, INV-01, SCN-INV-1", () => {
  it("가정·사용자 채널 신호를 묶고 관련 목록과 상세를 함께 갱신해요", async () => {
    const { family, user, refetched } = await setup();
    expect(supabase.channel.mock.calls).toEqual([
      ["family:family:changes", { config: { private: true } }],
      ["user:user:changes", { config: { private: true } }],
    ]);
    act(() => {
      family.signal("event-categories");
      family.signal("inventory-meta");
      user.signal("events");
      user.signal("todos");
      user.signal("unknown");
    });
    await elapse(299);
    expect(refetched()).toEqual([]);
    await elapse(1);
    expect(refetched().sort()).toEqual([
      "cart",
      "event-categories",
      "event-category-saved-colors",
      "events",
      "inventory",
      "inventory-meta",
      "todos",
    ]);
  });

  it.each(["success", "error"])(
    "저장이 %s 상태로 끝나면 대기 중인 신호를 한 번 조회해요",
    async (outcome) => {
      const { client, user, refetched, invalidateAfterChange } = await setup();
      let settle!: () => void;
      const writing = client
        .getMutationCache()
        .build(client, {
          mutationKey: ["todos"],
          mutationFn: () =>
            new Promise<void>((resolve, reject) => {
              settle =
                outcome === "success"
                  ? resolve
                  : () => reject(new Error("저장 실패"));
            }),
          onSuccess: () => invalidateAfterChange(["todos"]),
        })
        .execute(undefined)
        .catch(() => undefined);
      await elapse(0);
      act(() => user.signal("todos"));
      await elapse(300);
      expect(refetched()).toEqual([]);
      await act(async () => {
        settle();
        await writing;
      });
      expect(refetched()).toEqual(["todos"]);
    },
  );

  it("저장이 길어져도 첫 신호로부터 3초 안에 조회해요", async () => {
    const { client, user, refetched } = await setup();
    void client
      .getMutationCache()
      .build(client, {
        mutationKey: ["todos"],
        mutationFn: () => new Promise<void>(() => {}),
      })
      .execute(undefined);
    act(() => user.signal("todos"));
    await elapse(2900);
    act(() => user.signal("todos"));
    await elapse(100);
    expect(refetched()).toEqual(["todos"]);
  });

  it("일정 저장은 대기 중인 신호로 목록을 한 번 조회하고 완료를 기다려요", async () => {
    const { client, user, refetched, invalidateAfterChange } = await setup();
    const queryKey = ["events", "range"] as const;
    let finishFetch!: (events: string[]) => void;
    const observer = new QueryObserver(client, {
      queryKey,
      initialData: ["이전 일정"],
      staleTime: Infinity,
      queryFn: () =>
        new Promise<string[]>((resolve) => (finishFetch = resolve)),
    });
    const unsubscribe = observer.subscribe(() => {});
    const onSaved = vi.fn();
    const writing = client
      .getMutationCache()
      .build(client, {
        mutationKey: ["events"],
        mutationFn: async () => user.signal("events"),
        onSuccess: async () => {
          await invalidateAfterChange(["events"], {
            awaitRefetch: true,
          });
          onSaved();
        },
      })
      .execute(undefined);
    await elapse(300);
    expect(refetched()).toEqual(["events"]);
    expect(onSaved).not.toHaveBeenCalled();
    expect(observer.getCurrentResult().data).toEqual(["이전 일정"]);
    finishFetch(["저장한 일정"]);
    await writing;
    expect(observer.getCurrentResult().data).toEqual(["저장한 일정"]);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(refetched()).toEqual(["events"]);
    unsubscribe();
    client.clear();
  });

  it("가입·복귀·재연결·재구독에서 같은 복구 조회를 한 번씩 예약해요", async () => {
    const { family, user, result, refetched, invalidate } = await setup();
    act(() => {
      family.status("SUBSCRIBED");
      user.status("SUBSCRIBED");
    });
    await elapse(300);
    const recovered = refetched();
    expect(recovered).toContain("events");
    expect(recovered).toContain("dday-dismissals");
    expect(new Set(recovered).size).toBe(recovered.length);
    expect(result.current.connected).toBe(true);
    invalidate.mockClear();
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    });
    await elapse(300);
    expect(refetched()).toEqual(recovered);
    invalidate.mockClear();
    act(() => user.status("CHANNEL_ERROR"));
    expect(result.current.connected).toBe(false);
    act(() => user.status("SUBSCRIBED"));
    await elapse(300);
    expect(refetched()).toEqual(recovered);
    expect(result.current.connected).toBe(true);
  });

  it.each(["로그아웃", "가정 탈퇴"])(
    "%s 시 이전 채널과 예약된 조회를 버려요",
    async (reason) => {
      const { auth, family, refetched, rerender } = await setup();
      act(() => family.signal("events"));
      if (reason === "가정 탈퇴") rerender({ familyId: undefined });
      else act(() => auth("SIGNED_OUT", null));
      await elapse(300);
      act(() => family.signal("events"));
      await elapse(300);
      expect(refetched()).toEqual([]);
      expect(supabase.removeChannel).toHaveBeenCalledTimes(2);
      expect(supabase.channel).toHaveBeenCalledTimes(2);
    },
  );

  it("세션 갱신 전에 받은 재고 분류 신호로 장바구니도 갱신해요", async () => {
    const { auth, family, refetched } = await setup();
    act(() => {
      family.signal("inventory-meta");
      auth("TOKEN_REFRESHED", { ...session, access_token: "new" });
      family.signal("events");
    });
    await elapse(300);
    expect(refetched().sort()).toEqual(["cart", "inventory", "inventory-meta"]);
    expect(supabase.removeChannel).toHaveBeenCalledTimes(2);
    expect(supabase.channel).toHaveBeenCalledTimes(4);
  });
});
