"use client";

import { useEffect } from "react";
import { QUOTA_POLL_MS, QUOTA_CHECK_MS, QUOTA_INFLIGHT_MS } from "../constants/quotaConfig";
import { pollWhileVisible } from "@/shared/utils/visibilityPoll";
import { useFleetStore } from "@/shared/stores/fleetStore";
import { useQuotaStore } from "../stores/quotaStore";

// One request per host at a time, shared by every component showing that host's quota.
const inflight = new Map();

// The quota of hostKey's account (null = the viewed host), from the per-host cache.
// Asks the host only once the cached answer is older than QUOTA_POLL_MS; the host
// itself caches and backs off on 429, so the provider sees very few calls.
export function useQuota(busRef, { enabled = true, hostKey = null } = {}) {
  const currentKey = useFleetStore((s) => s.currentKey);
  const key = hostKey || currentKey || "local";
  const quota = useQuotaStore((s) => s.byHost[key] || null);

  useEffect(() => {
    if (!enabled || !busRef) return;
    const fetchQuota = () => {
      const cached = useQuotaStore.getState().byHost[key];
      if (cached && Date.now() - cached.fetchedAt < QUOTA_POLL_MS) return;
      if (Date.now() - (inflight.get(key) || 0) < QUOTA_INFLIGHT_MS) return;
      const bus = busRef.current;
      if (!bus) return;
      inflight.set(key, Date.now());
      bus.emit("quota:get", {}, (res) => {
        inflight.delete(key);
        if (res?.success && res.providers) useQuotaStore.getState().putQuota(key, res);
      });
    };
    fetchQuota();
    return pollWhileVisible(fetchQuota, QUOTA_CHECK_MS);
  }, [busRef, enabled, key]);

  return quota;
}
