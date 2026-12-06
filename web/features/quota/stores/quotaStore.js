"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { QUOTA_STORAGE_KEY } from "../constants/quotaConfig";

// Last quota:get answer per host (each host = its own Claude/Codex account), kept across
// reloads so switching host or reopening the app shows that host's number at once
// instead of asking the provider again (their usage endpoints answer 429 when polled hard).
export const useQuotaStore = create(
  persist(
    (set) => ({
      byHost: {},
      putQuota: (hostKey, res) => set((s) => ({ byHost: { ...s.byHost, [hostKey]: { ...res, fetchedAt: Date.now() } } }))
    }),
    { name: QUOTA_STORAGE_KEY }
  )
);
