"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createBrowserSupabaseClient } from "@/shared/api";
import type { PendingChangeAccess } from "@/shared/api/change-signals";

const queriesByTopic = {
  events: ["events"],
  "event-categories": [
    "event-categories",
    "event-category-saved-colors",
    "events",
  ],
  inventory: ["inventory"],
  "inventory-meta": ["inventory-meta", "inventory", "cart"],
  todos: ["todos"],
} as const;

const recoveryKeys = [
  "dday-dismissals",
  ...new Set(
    Object.values(queriesByTopic)
      .flat()
      .filter((key) => key !== "cart"),
  ),
];

const mutationsByQuery: Record<string, readonly string[]> = {
  events: ["events", "event-categories", "chat-data"],
  "event-categories": ["event-categories"],
  "event-category-saved-colors": ["event-categories"],
  inventory: [
    "inventory",
    "inventory-change",
    "inventory-meta",
    "cart-write",
    "chat-data",
  ],
  "inventory-meta": ["inventory-meta"],
  cart: ["cart-write", "chat-data"],
  todos: ["todos"],
  "dday-dismissals": ["dday-dismissals"],
};

const batchMs = 300;
const maxDelayMs = 3_000;

type BrowserClient = ReturnType<typeof createBrowserSupabaseClient>;
let removal = Promise.resolve<unknown>(undefined);

export function useChangeSignals(familyId?: string, userId?: string | null) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const activePending = useRef<PendingChangeAccess | null>(null);
  const [pendingAccess] = useState<PendingChangeAccess>(() => ({
    has: (root) => activePending.current?.has(root) ?? false,
    consume: (root) => activePending.current?.consume(root),
  }));

  useEffect(() => {
    if (!familyId || !userId) return;

    const client = createBrowserSupabaseClient();
    const pending = new Map<string, number>();
    const channels = new Map<string, ReturnType<BrowserClient["channel"]>>();
    const joined = new Set<string>();
    const topics = [`family:${familyId}:changes`, `user:${userId}:changes`];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let batchUntil = 0;
    let stopped = false;
    let generation = 0;
    let signedIn = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      clearTimeout(timer);
      if (pending.size === 0) return;
      const now = Date.now();
      let next = Infinity;
      for (const [key, deadline] of pending) {
        const mutating = queryClient.isMutating({
          predicate: (mutation) => {
            const root = mutation.options.mutationKey?.[0];
            return (
              typeof root === "string" && mutationsByQuery[key].includes(root)
            );
          },
        });
        const due = mutating ? deadline : Math.min(batchUntil, deadline);
        if (due > now) {
          next = Math.min(next, due);
          continue;
        }
        pending.delete(key);
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (next !== Infinity) timer = setTimeout(flush, next - now);
    };

    const queue = (keys: readonly string[]) => {
      if (stopped || !signedIn) return;
      const now = Date.now();
      if (batchUntil <= now) batchUntil = now + batchMs;
      for (const key of keys) {
        if (!pending.has(key)) pending.set(key, now + maxDelayMs);
      }
      flush();
    };
    const recover = () => {
      if (document.visibilityState !== "hidden") queue(recoveryKeys);
    };
    const updateConnection = () =>
      setConnected(navigator.onLine && joined.size === topics.length);
    const goOnline = () => {
      updateConnection();
      recover();
    };
    const unsubscribeMutations = queryClient
      .getMutationCache()
      .subscribe((event) => {
        if (event.type === "updated" && event.action.type !== "pending")
          flush();
      });
    activePending.current = {
      has: (root) => pending.has(root),
      consume: (root) => pending.delete(root),
    };

    const reset = () => {
      generation++;
      clearTimeout(reconnectTimer);
      if (!signedIn || stopped) {
        clearTimeout(timer);
        pending.clear();
        batchUntil = 0;
      }
      joined.clear();
      setConnected(false);
      const previous = [...channels.values()];
      channels.clear();
      removal = removal.then(() =>
        Promise.allSettled(
          previous.map((channel) => client.removeChannel(channel)),
        ),
      );
    };

    const subscribe = async (accessToken?: string) => {
      const attempt = generation;
      await removal;
      if (stopped || !signedIn || attempt !== generation) return;
      if (accessToken) await client.realtime.setAuth(accessToken);
      if (stopped || !signedIn || attempt !== generation) return;

      for (const topic of topics) {
        const channel = client.channel(topic, { config: { private: true } });
        channels.set(topic, channel);
        channel
          .on("broadcast", { event: "change" }, ({ payload }) => {
            if (attempt !== generation) return;
            const topic: unknown = payload?.topic;
            if (
              typeof topic === "string" &&
              Object.hasOwn(queriesByTopic, topic)
            )
              queue(queriesByTopic[topic as keyof typeof queriesByTopic]);
          })
          .subscribe((status) => {
            if (attempt !== generation) return;
            if (status === "SUBSCRIBED") {
              const bothJoined = joined.size === topics.length;
              joined.add(topic);
              if (!bothJoined && joined.size === topics.length) recover();
            } else {
              joined.delete(topic);
              if (status === "CLOSED") {
                clearTimeout(reconnectTimer);
                reconnectTimer = setTimeout(() => {
                  reset();
                  void subscribe();
                }, 1000);
              }
            }
            updateConnection();
          });
      }
    };

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (!session || session.user.id !== userId) {
        signedIn = false;
        reset();
      } else if (!signedIn || event === "TOKEN_REFRESHED") {
        signedIn = true;
        reset();
        void subscribe(session.access_token);
      }
    });

    window.addEventListener("focus", recover);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", updateConnection);
    document.addEventListener("visibilitychange", recover);
    return () => {
      stopped = true;
      subscription.unsubscribe();
      unsubscribeMutations();
      activePending.current = null;
      window.removeEventListener("focus", recover);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", updateConnection);
      document.removeEventListener("visibilitychange", recover);
      reset();
    };
  }, [familyId, queryClient, userId]);

  return { connected, pendingAccess };
}
