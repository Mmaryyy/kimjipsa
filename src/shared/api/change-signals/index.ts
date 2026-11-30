"use client";

import { createContext, useContext } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export const ChangeConnection = createContext<boolean | null>(null);

export function useChangePolling(fallback: number | false, paused = false) {
  const connected = useContext(ChangeConnection);
  if (connected === null) return { refetchInterval: paused ? false : fallback };

  return {
    refetchInterval: paused ? false : connected ? 300_000 : 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  } as const;
}

export const pendingChangeQueries = new WeakMap<
  QueryClient,
  Map<string, number>
>();

export function invalidateAfterChange(
  client: QueryClient,
  queryKey: QueryKey,
  { awaitRefetch = false } = {},
) {
  const root = queryKey[0];
  const pending = pendingChangeQueries.get(client);
  if (typeof root === "string" && pending?.has(root)) {
    // An editor awaiting fresh data must refetch before its mutation settles.
    if (!awaitRefetch)
      return client.invalidateQueries({ queryKey, refetchType: "none" });
    pending.delete(root);
  }
  return client.invalidateQueries({ queryKey });
}
