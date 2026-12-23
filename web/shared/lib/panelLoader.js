// Loads a panel's code on demand. A new deploy deletes the old chunks, so a page left open
// can ask for a file that is gone: that needs one reload, while a dropped network needs a retry.

import { reloadWhenHostReady } from "@/shared/utils/hostReady";
import { hasUnsavedEdits } from "./unsavedEdits";

export const PANEL_RETRY_DELAYS_MS = [1000, 3000, 8000, 15000];
const PROBE_TIMEOUT_MS = 8000;
const PRELOAD_IDLE_TIMEOUT_MS = 3000;
const RELOAD_MARK_PREFIX = "9remote_chunk_reload:";

const CHUNK_TYPE = /javascript|css/i;

/** "gone": this build's file no longer exists. "network": worth retrying. "broken": the code itself threw. */
export async function classifyLoadError(error, fetchFn = fetch) {
  const url = error?.request;
  if (!url) return /ChunkLoadError|CSS_CHUNK_LOAD_FAILED/.test(`${error?.name} ${error?.code}`) ? "network" : "broken";
  try {
    const res = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    res.body?.cancel?.().catch(() => {});
    if (res.status === 404 || res.status === 410) return "gone";
    if (res.ok && !CHUNK_TYPE.test(res.headers.get("content-type") || "")) return "gone";
  } catch {}
  return "network";
}

// True only the first time a given missing file is seen in this tab, so a reload never loops.
function claimReload(url) {
  try {
    const key = RELOAD_MARK_PREFIX + url;
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}

const browserDeps = {
  classify: classifyLoadError,
  claim: claimReload,
  reload: reloadWhenHostReady,
  unsaved: hasUnsavedEdits,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id)
};

/**
 * status: idle | loading | ready | failed (retrying by itself) | broken | stale (needs a reload).
 * Nothing is retried or reloaded unless a mounted panel is waiting for the code.
 */
export function createPanelLoader(load, overrides = {}) {
  const deps = { ...browserDeps, ...overrides };
  const listeners = new Set();
  let status = "idle";
  let Component = null;
  let inflight = null;
  let retries = 0;
  let timer = null;

  const set = (next) => {
    status = next;
    listeners.forEach((fn) => fn());
  };

  const settleFailure = async (error) => {
    const kind = await deps.classify(error);
    if (!listeners.size) return set("idle");
    if (kind === "broken") {
      console.error("[panel] code failed to run:", error);
      return set("broken");
    }
    if (kind === "gone") {
      set("stale");
      if (!deps.unsaved() && deps.claim(error.request)) await deps.reload();
      return;
    }
    const delay = PANEL_RETRY_DELAYS_MS[Math.min(retries, PANEL_RETRY_DELAYS_MS.length - 1)];
    retries += 1;
    set("failed");
    timer = deps.setTimer(start, delay);
  };

  function start() {
    deps.clearTimer(timer);
    timer = null;
    if (Component || inflight) return inflight || Promise.resolve();
    set("loading");
    inflight = Promise.resolve().then(load).then(
      (mod) => {
        Component = mod.default;
        inflight = null;
        set("ready");
      },
      (error) => settleFailure(error).finally(() => {
        inflight = null;
        // A panel that opened while a background attempt was failing still needs its code.
        if (status === "idle" && listeners.size) start();
      })
    );
    return inflight;
  }

  return {
    start,
    reload: () => deps.reload(),
    status: () => status,
    component: () => Component,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
        if (listeners.size || !timer) return;
        deps.clearTimer(timer);
        timer = null;
        retries = 0;
        status = "idle";
      };
    }
  };
}

const idle = () => new Promise((resolve) => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(resolve, { timeout: PRELOAD_IDLE_TIMEOUT_MS });
  else setTimeout(resolve, PRELOAD_IDLE_TIMEOUT_MS / 10);
});

/** Fetch panels one at a time while the page is idle; returns a cancel function. */
export function preloadPanels(panels) {
  if (navigator.connection?.saveData) return () => {};
  let cancelled = false;
  (async () => {
    for (const panel of panels) {
      await idle();
      if (cancelled) return;
      await panel.preload();
    }
  })();
  return () => { cancelled = true; };
}
