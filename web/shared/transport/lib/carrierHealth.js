import { CHANNELS, RTT_PROBE } from "@/shared/constants/transport";
import { termLog } from "@/shared/utils/termLog";
import { selectedIceTraffic } from "./controlRouting";
import { probeAdapter } from "./pmWatchers";

// Replacing a carrier is only right when that carrier is broken. A host that is busy, or a
// request that is slow by nature, goes quiet the same way — and a rebuild only adds load to it.

export const VERDICT = { alive: "alive", dead: "dead", quiet: "quiet" };

/**
 * What a run of missed round trips says about the lane they were sent on.
 * @param {boolean} inboundSince - the lane delivered something after the first probe's deadline
 * @param {boolean|null} otherAlive - the other lane answered (null = there is none to ask)
 * @param {boolean|null} iceAlive - the peer's ICE pair still moves (null = not a peer / unknown)
 */
export function judgeMisses({ misses, inboundSince = false, otherAlive = null, iceAlive = null }) {
  if (misses < RTT_PROBE.missesBeforeFailover) return VERDICT.quiet;
  if (inboundSince || otherAlive === true || iceAlive === false) return VERDICT.dead;
  return misses >= RTT_PROBE.quietMissesBeforeRedial ? VERDICT.dead : VERDICT.quiet;
}

export const lastAliveAt = (adapter) => Math.max(adapter?.lastInboundAt ?? 0, adapter?.lastMsgAt ?? 0);

export async function iceTraffic(adapter) {
  const pc = adapter?._pc;
  if (!pc?.getStats) return null;
  try { return selectedIceTraffic(await pc.getStats()); } catch { return null; }
}

const otherLane = (pm, adapter) => pm._adapters.get(adapter.constructor.id === "rtc" ? "ws" : "rtc");

/** A request went unanswered: is its lane alive, dead, or is the whole host quiet?
 *  Null when the host cannot answer probes. Asks made while one runs share its verdict. */
export function checkCarrier(pm, adapter, reason) {
  if (!adapter?.ready || !pm._srvCaps?.rttCtl) return Promise.resolve(null);
  if (pm._carrierCheck?.adapter === adapter) return pm._carrierCheck.verdict;
  const verdict = (async () => {
    if (await probeAdapter(pm, adapter, reason) !== false) return VERDICT.alive;
    const other = otherLane(pm, adapter);
    return other?.ready && await probeAdapter(pm, other, `${reason}-other`) === true ? VERDICT.dead : VERDICT.quiet;
  })().finally(() => { if (pm._carrierCheck?.verdict === verdict) pm._carrierCheck = null; });
  pm._carrierCheck = { adapter, verdict };
  return verdict;
}

/** The periodic check of the lane that carries control. */
export function createHealthTick(pm) {
  let run = null; // { adapter, misses, sentAt, missedAt, ice }
  return async function tick() {
    if (document.visibilityState === "hidden") { run = null; return; }
    if (!pm._srvCaps?.rttCtl || pm._rttPending.size) return;
    const carrier = pm._pickAdapter?.(CHANNELS.control);
    if (!carrier?.ready) return;
    const sentAt = Date.now();
    const alive = await probeAdapter(pm, carrier, "tick");
    if (!carrier.ready || alive == null) return; // torn down by another recovery path mid-probe
    // A reply that came after its deadline still proves the round trip: slow, not dead.
    if (alive || (carrier.lateRttAt ?? 0) >= (run?.sentAt ?? sentAt)) { run = null; return; }
    if (run?.adapter !== carrier) run = { adapter: carrier, misses: 0, sentAt, missedAt: Date.now(), ice: await iceTraffic(carrier) };
    run.misses++;
    if (run.misses < RTT_PROBE.missesBeforeFailover) return;
    const other = otherLane(pm, carrier);
    const otherAlive = other?.ready ? await probeAdapter(pm, other, "tick-other") : null;
    const ice = await iceTraffic(carrier);
    if (!carrier.ready || !run) return;
    const iceAlive = ice == null || run.ice == null ? null : ice > run.ice;
    const verdict = judgeMisses({ misses: run.misses, inboundSince: lastAliveAt(carrier) > run.missedAt, otherAlive, iceAlive });
    const id = carrier.constructor.id;
    termLog("switch", `rtt missed ×${run.misses} on ${id}: other=${otherAlive} ice=${iceAlive} → ${verdict}`);
    if (verdict !== VERDICT.dead) return;
    run = null;
    if (id !== "rtc") { carrier.retryNow?.("rtt-miss"); return; }
    if (other?.ready) pm.carryControlOnWs?.("rtt-miss");
    else pm._forceRestartRtc("rtt-miss");
  };
}
