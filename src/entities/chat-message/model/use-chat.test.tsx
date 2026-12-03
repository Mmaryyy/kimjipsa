import { act, renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type * as SharedApi from "@/shared/api";
import { ApiError, createBrowserSupabaseClient } from "@/shared/api";
import { PendingChangeQueries } from "@/shared/api/change-signals";
import { applyActions, retryChat } from "../api/api";
import { useChat, useChatActions } from "./use-chat";

vi.mock("@/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  createBrowserSupabaseClient: vi.fn(),
}));

vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  applyActions: vi.fn(),
  retryChat: vi.fn(),
}));

function observe(client: QueryClient, root: string) {
  const fetch = vi.fn(async () => "갱신된 데이터");
  const observer = new QueryObserver(client, {
    queryKey: [root, "list"],
    initialData: "기존 데이터",
    staleTime: Infinity,
    queryFn: fetch,
  });
  return { fetch, unsubscribe: observer.subscribe(() => {}) };
}

it("BOT-14 만료된 요청 재시도는 대화를 다시 조회해요", async () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const chat = observe(client, "chat");
  vi.mocked(retryChat).mockRejectedValue(
    new ApiError("chat_expired", "대화가 만료되었어요", 410),
  );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useChatActions(), { wrapper });
  act(() =>
    result.current.retry.mutate({ id: "run", clientRequestId: "request" }),
  );
  await waitFor(() => expect(result.current.retry.isError).toBe(true));
  expect(result.current.retry.error?.message).toBe("대화가 만료되었어요");
  expect(chat.fetch).toHaveBeenCalledOnce();
  chat.unsubscribe();
  unmount();
  client.clear();
});

it("BOT-07 소켓 신호가 없어도 변경 확인이 끝나면 재고와 일정을 갱신해요", async () => {
  vi.mocked(applyActions).mockResolvedValue(undefined);
  const client = new QueryClient();
  const inventory = observe(client, "inventory");
  const events = observe(client, "events");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useChatActions(), { wrapper });
  await act(async () => {
    await result.current.actions.mutateAsync({
      id: "run",
      version: 1,
      selected: [0],
    });
  });
  expect(inventory.fetch).toHaveBeenCalledOnce();
  expect(events.fetch).toHaveBeenCalledOnce();
  inventory.unsubscribe();
  events.unsubscribe();
  unmount();
  client.clear();
});

it("ADR-0024 RT2 대화 신호는 대기 중인 변경 신호가 없는 목록을 다시 조회해요", async () => {
  const subscribe = vi.fn();
  const on = vi.fn().mockReturnValue({ subscribe });
  vi.mocked(createBrowserSupabaseClient).mockReturnValue({
    channel: vi.fn(() => ({ on })),
    removeChannel: vi.fn(),
    auth: {
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
  } as unknown as ReturnType<typeof createBrowserSupabaseClient>);
  const client = new QueryClient();
  const inventory = observe(client, "inventory");
  const events = observe(client, "events");
  const pending = {
    has: (root: string) => root === "inventory",
    consume: () => {},
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <PendingChangeQueries.Provider value={pending}>
        {children}
      </PendingChangeQueries.Provider>
    </QueryClientProvider>
  );
  const { unmount } = renderHook(() => useChat("family"), { wrapper });
  await act(async () => {
    subscribe.mock.calls[0][0]("SUBSCRIBED");
  });
  await act(async () => {
    on.mock.calls[0][2]();
  });
  expect(events.fetch).toHaveBeenCalledTimes(2);
  expect(inventory.fetch).not.toHaveBeenCalled();
  inventory.unsubscribe();
  events.unsubscribe();
  unmount();
  client.clear();
});
