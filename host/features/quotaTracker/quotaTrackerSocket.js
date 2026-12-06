// Quota tracker socket handlers — one aggregate `quota:get` request returning
// every provider. TTL-cached and in-flight-deduped so multiple connected
// clients polling at once cost one fetch round.
import { QUOTA_TTL_MS, QUOTA_RATE_LIMIT_BACKOFF_MS } from "./constants.js";
import { fetchClaudeQuota } from "./fetchers/claudeFetcher.js";
import { fetchCodexQuota } from "./fetchers/codexFetcher.js";
import { fetchKimiQuota } from "./fetchers/kimiFetcher.js";
import { fetchGrokQuota } from "./fetchers/grokFetcher.js";

const FETCHERS = {
  claude: fetchClaudeQuota,
  codex: fetchCodexQuota,
  kimi: fetchKimiQuota,
  grok: fetchGrokQuota
};

let cache = { ts: 0, result: null, pending: null };
// Per provider: last good answer (served while the provider errors) and a 429 backoff deadline.
const lastGood = {};
const blockedUntil = {};

async function fetchOne(provider, fetcher) {
  if (Date.now() < (blockedUntil[provider] || 0)) {
    return lastGood[provider] || { provider, session: null, weekly: null, monthly: null, buckets: null, updatedAt: Date.now(), error: "HTTP 429 — rate limited, retrying later", status: "error" };
  }
  let res;
  try {
    res = await fetcher();
  } catch (e) {
    res = { provider, session: null, weekly: null, monthly: null, buckets: null, updatedAt: Date.now(), error: e?.message || String(e), status: "error" };
  }
  if (res?.httpStatus === 429) blockedUntil[provider] = Date.now() + (res.retryAfterMs || QUOTA_RATE_LIMIT_BACKOFF_MS);
  if (res?.status === "ok") { lastGood[provider] = res; return res; }
  // Keep showing the last real number, flagged with why it could not be refreshed.
  return lastGood[provider] && res?.status === "error" ? { ...lastGood[provider], error: res.error, stale: true } : res;
}

async function fetchAll() {
  const entries = await Promise.all(Object.entries(FETCHERS).map(async ([provider, fetcher]) => [provider, await fetchOne(provider, fetcher)]));
  return Object.fromEntries(entries);
}

export function setupQuotaTrackerHandlers(socket) {
  socket.on("quota:get", async (_payload, callback) => {
    const now = Date.now();
    if (cache.result && now - cache.ts < QUOTA_TTL_MS) {
      return callback?.({ success: true, providers: cache.result, cachedAt: cache.ts });
    }
    if (!cache.pending) {
      cache.pending = fetchAll()
        .then((result) => { cache = { ts: Date.now(), result, pending: null }; return result; })
        .catch(() => { cache.pending = null; return {}; });
    }
    try {
      const providers = await cache.pending;
      callback?.({ success: true, providers, cachedAt: cache.ts });
    } catch (e) {
      callback?.({ success: false, error: e?.message || "quota fetch failed" });
    }
  });
}
