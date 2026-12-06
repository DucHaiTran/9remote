"use client";

import { create } from "zustand";

// Per-chat token usage read from the host's transcript (ai:usage): { prompts, totals, codeMode, calibrated }.
export const useAiUsageStore = create((set) => ({
  bySession: {},
  setUsage: (sessionId, usage) => set((s) => ({ bySession: { ...s.bySession, [sessionId]: usage } }))
}));

/** The usage of the prompt `fromEnd` turns before the newest (0 = newest), or null. */
export function promptUsageFromEnd(usage, fromEnd) {
  const list = usage?.prompts;
  if (!list?.length || fromEnd == null || fromEnd < 0 || fromEnd >= list.length) return null;
  return list[list.length - 1 - fromEnd];
}

/** Share of the prompt's input that came from the cache (0..1), or null with no input. */
export function cacheHitRate(u) {
  const total = (u?.input || 0) + (u?.cacheRead || 0) + (u?.cacheWrite || 0);
  return total ? (u.cacheRead || 0) / total : null;
}

/** Fixed-precision USD for small per-prompt amounts. */
export function usd(n) {
  if (!n) return "$0";
  if (n < 0.01) return "<$0.01";
  return n < 10 ? `$${n.toFixed(2)}` : `$${n.toFixed(1)}`;
}

export const percent = (r) => (r == null ? "–" : `${Math.round(r * 100)}%`);
