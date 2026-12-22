import { spawnQuickTunnel, discardTunnel, hasLiveTunnel, getActiveTunnelUrl, markTunnelReachable } from "../utils/cloudflared.js";
import { TUNNEL_RATE_LIMITED, waitForRetry } from "../utils/tunnelGate.js";
import { probeTunnelOnce } from "../utils/dnsProbe.js";
import { computeDelay } from "../utils/backoff.js";
import { RETRY_CONFIG } from "../../lib/constants.js";
import { createLogger } from "../../lib/logger.js";
import { pushUiState } from "../core/localApi.js";
import { TUNNEL_DNS } from "../config.js";

const logger = createLogger("tunnel");

// Every loop that may still create or publish a tunnel; stop/start/shutdown cancels them all.
const activeLoops = new Set();
export function cancelActiveBgTunnel() {
  for (const ctx of activeLoops) ctx.cancelled = true;
  activeLoops.clear();
}

async function runLoop(fn) {
  const ctx = { cancelled: false };
  activeLoops.add(ctx);
  try { return await fn(ctx); }
  finally { activeLoops.delete(ctx); }
}

// Spawns until a tunnel is up. Null = cancelled, or another path brought one up in the meantime:
// spawning then would kill that one during startup's stale-pid cleanup.
async function spawnUntilUp(localPort, { onUrlUpdate, onRestart = null, config, ctx }) {
  for (let attempt = 1; !ctx.cancelled; attempt++) {
    if (hasLiveTunnel()) {
      logger.info("a tunnel is already live — standing down");
      return null;
    }
    try {
      const r = await spawnQuickTunnel(localPort, onUrlUpdate, onRestart);
      if (ctx.cancelled) { discardTunnel(r.child); return null; }
      pushUiState({ tunnelRetry: null });
      return r;
    } catch (err) {
      if (ctx.cancelled) return null;
      const limited = err?.code === TUNNEL_RATE_LIMITED;
      const retryAt = limited ? err.retryAt : Date.now() + computeDelay(config, attempt);
      logger.warn(`spawn attempt ${attempt} failed: ${err?.message || err} — next try at ${new Date(retryAt).toISOString()}`);
      pushUiState({ tunnelRetry: { reason: limited ? "rateLimited" : "failed", retryAt } });
      await waitForRetry(retryAt, ctx);
    }
  }
  return null;
}

// First spawn registers this restart handler in cloudflared.js; subsequent restarts reuse it
export function makeTunnelRestartHandler({ onUrlUpdate, setTunnel }) {
  return async (port) => {
    try {
      const r = await runLoop((ctx) => spawnUntilUp(port, { onUrlUpdate, config: RETRY_CONFIG.tunnelSpawn, ctx }));
      if (!r) return;
      // Other loops still waiting out a backoff have nothing left to recover.
      cancelActiveBgTunnel();
      setTunnel(r.child);
      await onUrlUpdate(r.tunnelUrl);
      logger.info(`Tunnel restarted: ${r.tunnelUrl}`);
    } catch (err) {
      logger.error(`Tunnel restart failed: ${err?.message || err}`);
    }
  };
}

// Background reconnect after the foreground spawn failed. Never gives up.
export function startBackgroundTunnelReconnect(localPort, { onUrlUpdate, onRestart, setActiveTunnel, onReady }) {
  cancelActiveBgTunnel(); // supersede any lingering loop from a previous start
  return runLoop(async (ctx) => {
    const r = await spawnUntilUp(localPort, { onUrlUpdate, onRestart, config: RETRY_CONFIG.tunnelRateLimit, ctx });
    if (!r) return;
    // A failure past this point (e.g. Worker sync) must not respawn a tunnel that is already up.
    try {
      setActiveTunnel?.(r.child);
      await onUrlUpdate?.(r.tunnelUrl);
      await onReady?.(r);
      logger.info(`bg tunnel up: ${r.tunnelUrl}`);
    } catch (err) {
      logger.error(`bg tunnel post-spawn failed: ${err?.message || err}`);
    }
  });
}

// The tunnel is up but its address does not answer yet (usually no DNS record so far).
// Keep it and publish the address once it works; a new tunnel would start that wait over.
export function publishWhenReachable({ child, tunnelUrl }, { onUrlUpdate, onReady, probe = probeTunnelOnce, intervalMs = TUNNEL_DNS.probeIntervalMs }) {
  cancelActiveBgTunnel();
  pushUiState({ tunnelRetry: { reason: "dnsPending", retryAt: null } });
  return runLoop(async (ctx) => {
    while (!ctx.cancelled && getActiveTunnelUrl() === tunnelUrl) {
      if ((await probe(tunnelUrl)).ok) {
        if (ctx.cancelled || getActiveTunnelUrl() !== tunnelUrl) return;
        markTunnelReachable(tunnelUrl);
        pushUiState({ tunnelRetry: null });
        await onUrlUpdate(tunnelUrl);
        await onReady?.({ child, tunnelUrl });
        logger.info(`tunnel reachable: ${tunnelUrl}`);
        return;
      }
      await waitForRetry(Date.now() + intervalMs, ctx);
    }
  }).catch((err) => logger.error(`publishing tunnel failed: ${err?.message || err}`));
}
