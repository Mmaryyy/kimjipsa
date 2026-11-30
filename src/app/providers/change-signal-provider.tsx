"use client";

import type { ReactNode } from "react";
import { useAccount } from "@/features/account";
import { ChangeConnection } from "@/shared/api/change-signals";
import { isMockDataEnabled } from "@/shared/config";
import { useChangeSignals } from "../model/use-change-signals";

export function ChangeSignalProvider({ children }: { children: ReactNode }) {
  const { data } = useAccount();
  const familyId = isMockDataEnabled() ? undefined : data?.membership?.familyId;
  const connected = useChangeSignals(familyId, data?.userId);
  return (
    <ChangeConnection.Provider value={familyId ? connected : null}>
      {children}
    </ChangeConnection.Provider>
  );
}
