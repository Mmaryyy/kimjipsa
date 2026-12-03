"use client";
import { useEffect, useMemo } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, createBrowserSupabaseClient } from "@/shared/api";
import { useInvalidateAfterChange } from "@/shared/api/change-signals";
import { isMockDataEnabled } from "@/shared/config";
import {
  fetchChat,
  fetchSettings,
  saveSettings,
  writeMemory,
  cancelChat,
  retryChat,
  applyReceipt,
  applyActions,
} from "../api/api";
import { mergeChatPages } from "./chat.utils";
export function useChat(familyId: string | undefined, userId?: string | null) {
  const queryClient = useQueryClient();
  const invalidateAfterChange = useInvalidateAfterChange();
  const query = useInfiniteQuery({
    queryKey: ["chat", familyId, "private", userId, "pages"],
    queryFn: ({ pageParam, signal }) => fetchChat(pageParam, signal),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore,
    enabled: !!familyId && !!userId,
    refetchInterval: 60000,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    if (!familyId || isMockDataEnabled()) return;
    const client = createBrowserSupabaseClient();
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", familyId] });
      void queryClient.invalidateQueries({ queryKey: ["ai-settings"] });
      void invalidateAfterChange(["inventory"]);
      void invalidateAfterChange(["events"]);
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    };
    const channel = client
      .channel(`family:${familyId}:chat`, { config: { private: true } })
      .on("broadcast", { event: "*" }, refresh)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") refresh();
      });
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        void client.removeChannel(channel);
        queryClient.removeQueries({ queryKey: ["chat"] });
        queryClient.removeQueries({ queryKey: ["ai-settings"] });
      } else if (session) void client.realtime.setAuth(session.access_token);
    });
    return () => {
      subscription.unsubscribe();
      void client.removeChannel(channel);
    };
  }, [familyId, invalidateAfterChange, queryClient]);
  const { data: pagination, refetch } = query;
  useEffect(() => {
    const pages = pagination?.pages;
    if (pages?.some((page) => page.sessionVersion !== pages[0].sessionVersion))
      void refetch();
  }, [pagination, refetch]);
  const data = useMemo(
    () => query.data && mergeChatPages(query.data.pages),
    [query.data],
  );
  return { ...query, data };
}
export function useChatActions(onRetryAccepted?: (id: string) => void) {
  const client = useQueryClient();
  const invalidateAfterChange = useInvalidateAfterChange();
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ["chat"] });
    await Promise.all([
      invalidateAfterChange(["inventory"]),
      invalidateAfterChange(["events"]),
    ]);
    await client.invalidateQueries({ queryKey: ["cart"] });
    await client.invalidateQueries({ queryKey: ["projects"] });
  };
  return {
    retry: useMutation({
      mutationFn: retryChat,
      onSuccess: (result) => {
        onRetryAccepted?.(result.id);
        return refresh();
      },
      onError: async (error) => {
        if (error instanceof ApiError && error.code === "chat_expired")
          await client.invalidateQueries({ queryKey: ["chat"] });
      },
    }),
    cancel: useMutation({ mutationFn: cancelChat, onSuccess: refresh }),
    actions: useMutation({
      mutationKey: ["chat-data"],
      mutationFn: applyActions,
      onSuccess: refresh,
    }),
    receipt: useMutation({
      mutationKey: ["chat-data"],
      mutationFn: applyReceipt,
      onSuccess: refresh,
    }),
  };
}
export function useAiSettings() {
  const client = useQueryClient();
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ["ai-settings"] });
    await client.invalidateQueries({ queryKey: ["chat"] });
  };
  return {
    query: useQuery({ queryKey: ["ai-settings"], queryFn: fetchSettings }),
    save: useMutation({ mutationFn: saveSettings, onSuccess: refresh }),
    memory: useMutation({ mutationFn: writeMemory, onSuccess: refresh }),
  };
}
