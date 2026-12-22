// A carrier is replaced only when that carrier is broken; a busy host or a slow request keeps it.
// Run from web/: node --import ./test/loader-alias.mjs --test test/carrierHealth.test.mjs
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { RTT_PROBE } from "../shared/constants/transport.js";
import { BEHAVIOR } from "../shared/constants/features.js";
import { createIntakeFor } from "../shared/transport/lib/pmConfig.js";
import { STREAM_EVENTS } from "../shared/transport/seqStream.js";

const listeners = {};
const connection = { type: "wifi", addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener() {} };
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, connection }, configurable: true });
globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { origin: "http://page", hostname: "page", protocol: "http:" };
globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
globalThis.window = { addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener() {}, location: { origin: "http://page" } };

const { judgeMisses, VERDICT, createHealthTick } = await import("../shared/transport/lib/carrierHealth.js");
const { attachWatchers } = await import("../shared/transport/lib/pmWatchers.js");
const { scheduleAckTimeout, deliver, dispatch } = await import("../shared/transport/lib/pmMessaging.js");
const { WsProtocol, retryDelay } = await import("../shared/transport/WsProtocol.js");

// answers: () => true replies at once, false never does, "late" replies after the deadline
function lane(id, answers, extra = {}) {
  const a = { ready: true, lastInboundAt: 0, retries: [], retryNow: (why) => a.retries.push(why), answers, sent: [], send: (ch, p) => { a.sent.push(p); return true; }, ...extra };
  Object.defineProperty(a, "constructor", { value: { id } });
  return a;
}
function makePm({ rtc, ws }) {
  const pm = {
    _adapters: new Map(Object.entries({ rtc, ws }).filter(([, v]) => v)), _srvCaps: { rttCtl: true, promptDedupe: true },
    _rttPending: new Map(), _rttLate: new Map(), _rttSeq: 0, _pendingAcks: new Map(), _ackTimers: new Map(), _ackTimeoutMs: 5000, _admitQueue: [],
    _outLog: { replayList: () => [], markSent() {} }, _intakeSeq: { setPaused() {} }, _wsCallbacks: {}, _auth: {},
    _seqActive: () => true, carried: [], forced: [], restarted: [], retried: [],
    carryControlOnWs: (w) => pm.carried.push(w), _forceRestartRtc: (w) => pm.forced.push(w), _restartRtc: (w) => pm.restarted.push(w), retryNow: (w) => pm.retried.push(w),
    _pickAdapter: () => (rtc?.ready ? rtc : ws?.ready ? ws : null), _shouldRenegotiate: () => true,
    _sendOnAdapter(a, env) {
      const reply = () => deliver(pm, { event: STREAM_EVENTS.RTT_ACK, args: env.args });
      const how = a.answers();
      if (how === true) setTimeout(reply, 10);
      if (how === "late") setTimeout(reply, RTT_PROBE.timeoutMs + 500);
      return true;
    }
  };
  return pm;
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
async function pass(ms) { for (let t = 0; t < ms; t += 100) { mock.timers.tick(100); await flush(); } }
async function watch(pm, ms) {
  const tick = createHealthTick(pm);
  const timer = setInterval(tick, RTT_PROBE.intervalMs);
  await pass(ms);
  clearInterval(timer);
}
const clock = (t) => { mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e6 }); t.after(() => mock.timers.reset()); };

test("misses alone do not condemn a lane until the long limit", () => {
  assert.equal(judgeMisses({ misses: 2 }), VERDICT.quiet);
  assert.equal(judgeMisses({ misses: 2, iceAlive: true, otherAlive: false }), VERDICT.quiet);
  assert.equal(judgeMisses({ misses: RTT_PROBE.quietMissesBeforeRedial }), VERDICT.dead);
});
test("evidence against the lane condemns it on the second miss", () => {
  for (const proof of [{ inboundSince: true }, { otherAlive: true }, { iceAlive: false }]) assert.equal(judgeMisses({ misses: 2, ...proof }), VERDICT.dead);
  assert.equal(judgeMisses({ misses: 1, otherAlive: true }), VERDICT.quiet);
});

test("host busy for 12 s: neither lane is touched", async (t) => {
  clock(t);
  const until = Date.now() + 12000;
  const answers = () => Date.now() > until;
  const rtc = lane("rtc", answers), ws = lane("ws", answers), pm = makePm({ rtc, ws });
  await watch(pm, 30000);
  assert.deepEqual([pm.carried, pm.forced, ws.retries], [[], [], []]);
});
test("only WS, host busy for 12 s: the socket is kept", async (t) => {
  clock(t);
  const until = Date.now() + 12000;
  const ws = lane("ws", () => Date.now() > until), pm = makePm({ ws });
  await watch(pm, 30000);
  assert.deepEqual(ws.retries, []);
});
test("a link slower than the probe deadline is slow, not dead", async (t) => {
  clock(t);
  const ws = lane("ws", () => "late"), pm = makePm({ ws });
  await watch(pm, 60000);
  assert.deepEqual(ws.retries, []);
});
test("RTC dead while WS answers: control moves to WS", async (t) => {
  clock(t);
  const pm = makePm({ rtc: lane("rtc", () => false), ws: lane("ws", () => true) });
  await watch(pm, 13000);
  assert.deepEqual(pm.carried, ["rtt-miss"]);
});
test("a lone WS that never answers is still re-dialled", async (t) => {
  clock(t);
  const ws = lane("ws", () => false), pm = makePm({ ws });
  await watch(pm, 30000);
  assert.deepEqual(ws.retries, ["rtt-miss"]);
});

test("a slow request on a healthy lane rebuilds nothing", async (t) => {
  clock(t);
  const pm = makePm({ rtc: lane("rtc", () => true), ws: lane("ws", () => true) });
  pm._pendingAcks.set("a1", () => {});
  scheduleAckTimeout(pm, "a1", { event: "gitPush" });
  await pass(60000);
  assert.deepEqual([pm.carried, pm.forced], [[], []]);
  assert.ok(pm._ackTimers.has("a1"), "still watched");
});
test("a slow prompt is repeated over WS once and rebuilds nothing", async (t) => {
  clock(t);
  const ws = lane("ws", () => true), pm = makePm({ rtc: lane("rtc", () => true), ws });
  pm._pendingAcks.set("a1", () => {});
  scheduleAckTimeout(pm, "a1", { event: "ai:prompt", args: [{ promptId: "p" }] });
  await pass(40000);
  assert.deepEqual(pm.carried, []);
  assert.equal(ws.sent.length, 1);
});
test("an unanswered request on a dead RTC lane still moves to WS", async (t) => {
  clock(t);
  const pm = makePm({ rtc: lane("rtc", () => false), ws: lane("ws", () => true) });
  pm._pendingAcks.set("a1", () => {});
  scheduleAckTimeout(pm, "a1", { event: "gitGraph" });
  await pass(8000);
  assert.deepEqual(pm.carried, ["ack-timeout:gitGraph"]);
});
test("many unanswered requests share one check", async (t) => {
  clock(t);
  const rtc = lane("rtc", () => false), pm = makePm({ rtc, ws: lane("ws", () => false) });
  for (let i = 0; i < 9; i++) { pm._pendingAcks.set(`a${i}`, () => {}); scheduleAckTimeout(pm, `a${i}`, { event: "gitBranch" }); }
  await pass(9000);
  assert.equal(pm._rttSeq, 2);
  assert.deepEqual(pm.carried, []);
});

test("new speed estimates keep the socket; a new kind of link re-dials it", async (t) => {
  clock(t);
  const ws = lane("ws", () => true), pm = makePm({ ws });
  const w = attachWatchers(pm);
  t.after(() => { w.detach(); connection.type = "wifi"; });
  for (let i = 0; i < 10; i++) { listeners.change(); await pass(3000); }
  assert.deepEqual([pm.retried, ws.retries], [[], []]);
  connection.type = "cellular";
  listeners.change();
  await pass(3000);
  assert.deepEqual(pm.retried, ["net-change"]);
});

test("a speed estimate that changes because the host went quiet keeps the socket", async (t) => {
  clock(t);
  const until = Date.now() + 12000;
  const ws = lane("ws", () => Date.now() > until), pm = makePm({ ws });
  const w = attachWatchers(pm);
  t.after(() => w.detach());
  for (let i = 0; i < 5; i++) { listeners.change(); await pass(3000); }
  assert.deepEqual([pm.retried, ws.retries], [[], []]);
});

test("a new tunnel URL leaves a LAN socket alone", () => {
  const ws = lane("ws", () => true, { connectionMode: "local" }), pm = makePm({ ws });
  pm._auth = { tunnelUrl: "https://old" };
  pm._intakeSeq = createIntakeFor(pm);
  dispatch(pm, "tunnel:updated", { args: [{ status: "ready", tunnelUrl: "https://new" }] }, "rtc");
  assert.deepEqual(ws.retries, []);
  assert.equal(pm._auth.tunnelUrl, "https://new");
  ws.connectionMode = "tunnel";
  dispatch(pm, "tunnel:updated", { args: [{ status: "ready", tunnelUrl: "https://newer" }] }, "rtc");
  assert.deepEqual(ws.retries, ["tunnel-updated"]);
});

test("a repeated announcement without rttCtl keeps the lane checks on", () => {
  const pm = makePm({ ws: lane("ws", () => true) });
  pm._intakeSeq = createIntakeFor(pm);
  dispatch(pm, "srvCaps", { env2: 1, seqCtl: 1 }, "ws");
  assert.equal(pm._srvCaps.rttCtl, true);
});

test("no answer from the address service: the known address is dialled again", async () => {
  const ws = new WsProtocol();
  let dials = 0;
  ws._connectInternal = () => { dials++; };
  ws._maxAttempts = 5;
  ws._auth = { tunnelUrl: "https://t", apiKey: "k" };
  const fetchWas = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  await ws._doRetry();
  assert.equal(dials, 1);
  let asked = 0;
  globalThis.fetch = async () => { asked++; };
  ws._auth.tunnelUrl = "http://page";
  await ws._doRetry();
  globalThis.fetch = fetchWas;
  assert.deepEqual([dials, asked], [2, 0]);
});

test("retries grow to a ceiling, except while the host updates itself", () => {
  const d = [1, 2, 3, 10].map((n) => retryDelay(n));
  assert.ok(d[0] < d[1] && d[1] < d[2]);
  assert.equal(d[3], BEHAVIOR.retry.maxInterval);
  assert.equal(retryDelay(10, true), BEHAVIOR.retry.interval);
});
test("a socket that keeps opening and dropping backs off", () => {
  const ws = new WsProtocol();
  let dials = 0; const waits = [];
  ws._connectInternal = () => { dials++; };
  ws._scheduleRetry = (n) => { waits.push(n); };
  for (let i = 0; i < 4; i++) { ws._openedAt = Date.now(); ws._retryAttempt = 0; ws._forceReconnect(); }
  assert.equal(dials, 1);
  assert.deepEqual(waits, [2, 3, 4]);
});
