// Which address the page ends up on: the stored tunnel address is dialled at once, a dead LAN
// address costs a moment instead of 20 s, and a slow LAN is still used. Real socket.io servers.
// Run: node --import ./test/loader-alias.mjs test/firstDial.test.mjs
import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { Server } from "socket.io";

globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
globalThis.window = { location: { protocol: "http:", origin: "http://page.local" }, addEventListener() {}, removeEventListener() {} };
globalThis.location = { protocol: "http:", host: "page.local", hostname: "page.local" };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.sessionStorage = globalThis.localStorage;

const { LocalFirstAdapter } = await import("../shared/transport/adapters/LocalFirstAdapter.js");
const { WsProtocol } = await import("../shared/transport/WsProtocol.js");
const { ProtocolManager } = await import("../shared/transport/ProtocolManager.js");
const { FEATURES } = await import("../shared/constants/features.js");
const { setTrust } = await import("../shared/transport/lib/deviceTrust.js");
const { LAN_HEAD_START_MS } = await import("../shared/constants/transport.js");

const closers = [];
after(() => { for (const c of closers) c(); setTimeout(() => process.exit(process.exitCode || 0), 100).unref(); });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (ok, ms = 9000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await wait(20); } return true; };
const listen = (s) => new Promise((resolve) => s.listen(0, "127.0.0.1", () => resolve(s.address().port)));

async function host() {
  const server = http.createServer();
  const io = new Server(server);
  const port = await listen(server);
  closers.push(() => { io.close(); server.close(); });
  return { port, io, url: `http://127.0.0.1:${port}` };
}
// Accepts the connection, then answers only after `delayMs` (Infinity: never).
async function slow(port, delayMs) {
  const open = new Set();
  const s = net.createServer((c) => {
    open.add(c); c.on("error", () => {}); c.pause();
    if (delayMs === Infinity) return;
    setTimeout(() => { const u = net.connect(port, "127.0.0.1"); u.on("error", () => c.destroy()); c.on("close", () => u.destroy()); u.on("close", () => c.destroy()); c.pipe(u); u.pipe(c); }, delayMs);
  });
  const p = await listen(s);
  closers.push(() => { for (const c of open) c.destroy(); s.close(); });
  return `127.0.0.1:${p}`;
}
const refused = "127.0.0.1:1";

function dial(localIp, tunnelUrl) {
  const t0 = Date.now(), opened = [];
  let failedAt = 0;
  const stop = new LocalFirstAdapter({ tunnelUrl, localIp }).connect({ onSocket: (s, mode) => { opened.push({ s, mode, at: Date.now() - t0 }); }, onFail: () => { failedAt = Date.now() - t0; } });
  closers.push(() => { stop(); opened.forEach((o) => o.s.disconnect()); });
  return { opened, stop, failedAt: () => failedAt };
}

test("dead LAN address: the tunnel is up right after the head start", { concurrency: true }, async () => {
  const h = await host();
  const d = dial(await slow(0, Infinity), h.url);
  assert.ok(await until(() => d.opened.length));
  assert.equal(d.opened[0].mode, "tunnel");
  assert.ok(d.opened[0].at < LAN_HEAD_START_MS + 700, `took ${d.opened[0].at} ms`);
});

test("refusing LAN address: straight to the tunnel", async () => {
  const h = await host();
  const d = dial(refused, h.url);
  assert.ok(await until(() => d.opened.length));
  assert.ok(d.opened[0].at < 700);
});

test("quick LAN wins and the tunnel is never dialled", async () => {
  const lan = await host(), tunnel = await host();
  let tunnelHits = 0;
  tunnel.io.on("connection", () => { tunnelHits++; });
  const d = dial(`127.0.0.1:${lan.port}`, tunnel.url);
  await until(() => d.opened.length);
  await wait(LAN_HEAD_START_MS + 300);
  assert.deepEqual([d.opened.length, d.opened[0].mode, tunnelHits], [1, "local", 0]);
});

test("slow LAN with a dead tunnel is still used", async () => {
  const lan = await host();
  const d = dial(await slow(lan.port, 2500), `http://${refused}`);
  assert.ok(await until(() => d.opened.length));
  assert.equal(d.opened[0].mode, "local");
  assert.equal(d.failedAt(), 0, "no failure while the LAN dial was alive");
});

test("both dead: one failure, no socket", async () => {
  const d = dial(refused, `http://${refused}`);
  assert.ok(await until(() => d.failedAt()));
  assert.equal(d.opened.length, 0);
});

test("stopping a dial opens nothing later", async () => {
  const lan = await host(), tunnel = await host();
  const d = dial(await slow(lan.port, 300), tunnel.url);
  d.stop();
  await wait(LAN_HEAD_START_MS + 400);
  assert.deepEqual([d.opened.length, d.failedAt()], [0, 0]);
});

function carrier(auth) {
  const ws = new WsProtocol(), states = [];
  ws.on("stateChange", (s) => states.push(s));
  ws.connect({ auth: { socketOptions: {}, ...auth } });
  closers.push(() => ws.disconnect());
  return { ws, states };
}

test("LAN that answers after the tunnel takes over, on a host that drops the older socket", async () => {
  FEATURES.localFirstConnection = true; // off in the shipped build; the path must still be right when it is turned on
  const h = await host();
  let current = null;
  h.io.on("connection", (s) => { const old = current; current = s; old?.disconnect(true); });
  const { ws, states } = carrier({ tunnelUrl: h.url, localIp: await slow(h.port, 2200) });
  assert.ok(await until(() => ws.ready));
  assert.equal(ws.connectionMode, "tunnel");
  assert.ok(await until(() => ws.connectionMode === "local" && ws.ready));
  await wait(1500);
  assert.equal(ws.ready, true);
  assert.equal(ws.connectionMode, "local");
  assert.equal(ws.socket.id, current.id);
  assert.equal(states.filter((s) => s === "open").length, 2, states.join());
});

test("a fresh address replaces a dial that hangs, and leaves an open socket alone", async () => {
  const h = await host();
  const auth = { tunnelUrl: `http://${await slow(0, Infinity)}` };
  const { ws } = carrier(auth);
  await wait(200);
  ws._auth.tunnelUrl = h.url;
  ws.useFreshAddress();
  assert.ok(await until(() => ws.ready, 1500));
  const socket = ws.socket;
  ws._auth.tunnelUrl = "http://elsewhere.invalid";
  ws.useFreshAddress();
  assert.equal(ws.socket, socket);
});

// The page's whole start: address service answers after 1.5 s.
async function start({ apiKey, stored, fresh }) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { await wait(1500); return new Response(JSON.stringify({ tunnelUrl: fresh })); };
  const updates = [];
  const pm = new ProtocolManager({ tunnelUrl: stored, localIp: null, apiKey, deviceId: "d", socketOptions: { auth: { apiKey } }, onUrlUpdate: (u) => updates.push(u.tunnelUrl) }, null);
  closers.push(() => pm.disconnect());
  const t0 = Date.now();
  pm.connect();
  assert.ok(await until(() => pm.connected));
  globalThis.fetch = realFetch;
  return { ms: Date.now() - t0, pm, updates };
}

test("the stored address is used without waiting for the address service", async () => {
  const h = await host();
  const r = await start({ apiKey: "k-none", stored: h.url, fresh: h.url });
  assert.ok(r.ms < 700, `took ${r.ms} ms`);
});

test("a stale stored address gives way to the fresh one, which is stored", async () => {
  const h = await host();
  const r = await start({ apiKey: "k-stale", stored: `http://${await slow(0, Infinity)}`, fresh: h.url });
  assert.ok(r.ms < 2300, `took ${r.ms} ms`);
  assert.deepEqual(r.updates.filter(Boolean), [h.url]);
});

test("a device secret that would travel unsealed waits for the confirmed address", async () => {
  setTrust("k-plain", { tail: "secret" });
  const h = await host(), stale = await host();
  let leaked = 0;
  stale.io.on("connection", () => { leaked++; });
  const r = await start({ apiKey: "k-plain", stored: stale.url, fresh: h.url });
  assert.ok(r.ms >= 1400);
  assert.equal(leaked, 0);
});
