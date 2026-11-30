import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type * as SharedApi from "@/shared/api";
import { ApiError, createBrowserSupabaseClient } from "@/shared/api";
import { pendingChangeQueries } from "@/shared/api/change-signals";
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

it("BOT-14 만료된 요청 재시도는 대화를 다시 조회해요", async () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  vi.mocked(retryChat).mockRejectedValue(
    new ApiError("chat_expired", "대화가 만료되었어요", 410),
  );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useChatActions(), { wrapper });
  act(() =>
    result.current.retry.mutate({ id: "run", clientRequestId: "request" }),
  );
  await waitFor(() => expect(result.current.retry.isError).toBe(true));
  expect(result.current.retry.error?.message).toBe("대화가 만료되었어요");
  expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["chat"] });
  client.clear();
});

it("BOT-07 소켓 신호가 없어도 변경 확인이 끝나면 재고와 일정을 갱신해요", async () => {
  vi.mocked(applyActions).mockResolvedValue(undefined);
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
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
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["inventory"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["events"] });
  unmount();
  client.clear();
});

it("ADR-0024 RT2 대화 신호는 대기 중인 변경 신호가 없는 목록을 다시 조회해요", () => {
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
  const invalidate = vi.spyOn(client, "invalidateQueries");
  pendingChangeQueries.set(client, new Map([["inventory", 3000]]));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { unmount } = renderHook(() => useChat("family"), { wrapper });

  act(() => {
    subscribe.mock.calls[0][0]("SUBSCRIBED");
    on.mock.calls[0][2]();
  });
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["inventory"],
    refetchType: "none",
  });
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["inventory"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["events"] });
  unmount();
  pendingChangeQueries.delete(client);
  client.clear();
});
