// The host's side of overlapping WebRTC reconnects, against a stand-in for node-datachannel
// whose events arrive late, as the native ones do.
// Run: cd host && node --test test/webrtcPeerLifecycle.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { WebRtcProtocol, __setNodeDataChannelForTest } from "../transport/WebRtcProtocol.js";
import { createCandidateQueue, fits, offerUfrag } from "../transport/iceCandidates.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SETTLED = 60;
const sdp = (ufrag) => `v=0\r\na=ice-ufrag:${ufrag}\r\na=ice-pwd:x\r\n`;
const cand = (ufrag, ip = "10.0.0.1") => `candidate:1 1 udp 1 ${ip} 9 typ host ufrag ${ufrag}`;

let peers = [];
class FakePeer {
  constructor() { this.added = []; this.remote = null; this.closed = false; peers.push(this); }
  onStateChange(fn) { this.state = fn; }
  onDataChannel(fn) { this.channel = fn; }
  onLocalDescription(fn) { this.local = fn; }
  onLocalCandidate(fn) { this.localCandidate = fn; }
  onGatheringStateChange(fn) { this.gathering = fn; }
  setRemoteDescription(s) { if (s === "bad") throw new Error("bad sdp"); this.remote = s; }
  setLocalDescription() { setTimeout(() => this.local(`answer-to ${this.remote}`, "answer"), 1); }
  addRemoteCandidate(c) { if (this.closed) throw new Error("Got a remote candidate without ICE transport"); this.added.push(c); }
  close() { if (this.closed) return; this.closed = true; setTimeout(() => this.state("closed"), 5); }
}
__setNodeDataChannelForTest({ PeerConnection: FakePeer });

function channel(peer, label) {
  const on = {};
  peer.channel({ getLabel: () => label, onOpen: (f) => { on.open = f; }, onClosed: (f) => { on.closed = f; }, onError() {}, onMessage: (f) => { on.message = f; }, sendMessage: () => true, bufferedAmount: () => 0 });
  return on;
}

async function setup() {
  peers = [];
  const sent = [], states = [];
  let receive;
  const rtc = new WebRtcProtocol();
  rtc.on("stateChange", (s) => states.push(s));
  await rtc.connect({ auth: { socketId: "s" }, signaling: { on: (f) => { receive = f; }, off() {}, send: (m) => sent.push(m) } });
  return { rtc, sent, states, receive, answers: () => sent.filter((m) => m.type === "answer") };
}

const openPeer = (peer) => { const c = channel(peer, "control"), b = channel(peer, "binary"); c.open(); b.open(); return { c, b }; };

test("a burst of queued offers builds one peer, for the newest offer", async () => {
  const t = await setup();
  for (const u of ["aaaa", "bbbb", "cccc"]) { t.receive({ type: "offer", sdp: sdp(u) }); t.receive({ type: "ice", candidate: cand(u), mid: "0" }); }
  await wait(SETTLED);
  assert.equal(peers.length, 1);
  assert.equal(offerUfrag(peers[0].remote), "cccc");
  assert.deepEqual(peers[0].added, [cand("cccc")]);
  assert.equal(t.answers().length, 1);
  t.rtc.disconnect();
});

test("candidates that overtake their offer wait for it", async () => {
  const t = await setup();
  t.receive({ type: "offer", sdp: sdp("aaaa") });
  await wait(SETTLED);
  t.receive({ type: "ice", candidate: cand("bbbb"), mid: "0" });
  assert.deepEqual(peers[0].added, []);
  t.receive({ type: "offer", sdp: sdp("bbbb") });
  await wait(SETTLED);
  assert.deepEqual(peers[1].added, [cand("bbbb")]);
  t.rtc.disconnect();
});

test("a closed peer is let go: late candidates never reach it", async () => {
  const t = await setup();
  t.receive({ type: "offer", sdp: sdp("aaaa") });
  await wait(SETTLED);
  openPeer(peers[0]);
  assert.equal(t.rtc.ready, true);
  peers[0].close();
  await wait(20);
  assert.equal(t.rtc.state, "closed");
  assert.equal(t.rtc._pc, null);
  t.receive({ type: "ice", candidate: cand("aaaa"), mid: "0" });
  t.receive({ type: "ice", candidate: "", mid: "0" });
  await wait(20);
  assert.deepEqual(peers[0].added, []);
  t.rtc.disconnect();
});

test("late events of a replaced peer do not close the new one", async () => {
  const t = await setup();
  t.receive({ type: "offer", sdp: sdp("aaaa") });
  await wait(SETTLED);
  const old = openPeer(peers[0]);
  t.receive({ type: "offer", sdp: sdp("bbbb") });
  await wait(SETTLED);
  assert.equal(t.rtc.ready, false, "the dropped lane must not count as open");
  openPeer(peers[1]);
  old.c.closed(); old.b.closed(); peers[0].state("closed"); peers[0].localCandidate(cand("aaaa"), "0");
  assert.equal(t.rtc.ready, true);
  assert.equal(t.rtc._pc, peers[1]);
  assert.equal(t.states.filter((s) => s === "open").length, 2, "the new lane announces itself, so waiting messages flush");
  assert.ok(!t.sent.some((m) => m.type === "ice"));
  t.rtc.disconnect();
});

test("an offer the library refuses is reported, not thrown", async () => {
  const unhandled = [];
  const seen = (e) => unhandled.push(e);
  process.on("unhandledRejection", seen);
  const t = await setup();
  t.receive({ type: "offer", sdp: "bad" });
  await wait(SETTLED);
  process.off("unhandledRejection", seen);
  assert.deepEqual(unhandled, []);
  assert.ok(t.sent.some((m) => m.type === "error"));
  assert.equal(t.rtc._pc, null);
  t.rtc.disconnect();
});

test("an offer still settling when the session ends builds nothing", async () => {
  const t = await setup();
  t.receive({ type: "offer", sdp: sdp("aaaa") });
  t.rtc.disconnect();
  await wait(SETTLED);
  assert.equal(peers.length, 0);
});

test("candidates are matched by ufrag, and the wait list is bounded", () => {
  assert.ok(fits({ candidate: "candidate:1 1 udp 1 10.0.0.1 9 typ host" }, "aaaa"), "no ufrag: accepted");
  assert.ok(!fits({ candidate: "", ufrag: "bbbb" }, "aaaa"));
  const q = createCandidateQueue();
  for (let i = 0; i < 500; i++) q.hold({ candidate: cand("aaaa", `10.0.0.${i}`) });
  q.hold({ candidate: "" });
  assert.equal(q.size, 64);
  q.hold({ candidate: cand("bbbb") });
  assert.equal(q.take("bbbb").length, 1);
  assert.equal(q.size, 63);
});
