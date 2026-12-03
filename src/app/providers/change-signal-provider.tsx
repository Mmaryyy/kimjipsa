"use client";

import type { ReactNode } from "react";
import { useAccount } from "@/features/account";
import {
  ChangeConnection,
  PendingChangeQueries,
} from "@/shared/api/change-signals";
import { isMockDataEnabled } from "@/shared/config";
import { useChangeSignals } from "../model/use-change-signals";

export function ChangeSignalProvider({ children }: { children: ReactNode }) {
  const { data } = useAccount();
  const familyId = isMockDataEnabled() ? undefined : data?.membership?.familyId;
  const { connected, pendingAccess } = useChangeSignals(familyId, data?.userId);
  return (
    <ChangeConnection.Provider value={familyId ? connected : null}>
      <PendingChangeQueries.Provider value={pendingAccess}>
        {children}
      </PendingChangeQueries.Provider>
    </ChangeConnection.Provider>
  );
}
