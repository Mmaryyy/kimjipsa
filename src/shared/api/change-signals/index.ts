"use client";

import { createContext, useCallback, useContext } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";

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

export interface PendingChangeAccess {
  has(root: string): boolean;
  consume(root: string): void;
}

export const PendingChangeQueries = createContext<PendingChangeAccess | null>(
  null,
);

export function useInvalidateAfterChange() {
  const client = useQueryClient();
  const pending = useContext(PendingChangeQueries);
  return useCallback(
    (queryKey: QueryKey, { awaitRefetch = false } = {}) => {
      const root = queryKey[0];
      if (typeof root === "string" && pending?.has(root)) {
        // An editor awaiting fresh data must refetch before its mutation settles.
        if (!awaitRefetch)
          return client.invalidateQueries({ queryKey, refetchType: "none" });
        pending.consume(root);
      }
      return client.invalidateQueries({ queryKey });
    },
    [client, pending],
  );
}
