// Quota tracker display config — provider labels, urgency thresholds, poll cadence.

export const QUOTA_POLL_MS = 300000; // matches host-side QUOTA_TTL_MS; a cached answer younger than this is reused
export const QUOTA_CHECK_MS = 30000; // how often the cache's age is checked (no request unless stale)
export const QUOTA_INFLIGHT_MS = 30000; // a request unanswered this long no longer blocks a new one
export const QUOTA_STORAGE_KEY = "9remote:quotaByHost";

export const PROVIDER_LABELS = {
  claude: "Claude",
  codex: "Codex",
  kimi: "Kimi",
  grok: "Grok"
};

// Urgency curve: quiet under 60%, warn 60-80%, alert above.
export const QUOTA_WARN_PCT = 60;
export const QUOTA_CRITICAL_PCT = 80;

export function quotaBarColor(usedPct) {
  if (usedPct < QUOTA_WARN_PCT) return "bg-text-muted/40";
  if (usedPct < QUOTA_CRITICAL_PCT) return "bg-yellow-500";
  return "bg-red-500";
}
