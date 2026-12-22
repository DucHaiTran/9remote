// Quick tunnels against a fake cloudflared and sample logs: address parsing, rate limit, DNS wait.
// Run: node --test host/test/tunnelQuick.test.mjs   (no network, no real tunnel, own HOME)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "9remote-tunnel-test-"));
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.NREMOTE_LOCAL_API_PORT = "1"; // UI pushes must not reach a running host
const BIN = path.join(HOME, ".9remote", "bin", "cloudflared");
fs.mkdirSync(path.dirname(BIN), { recursive: true });
const CALLS = path.join(HOME, "calls");
const GATE = path.join(HOME, ".9remote", "state", "tunnelRateLimit.json");

const log = await import("../cli/utils/cloudflaredLog.js");
const gate = await import("../cli/utils/tunnelGate.js");
const cf = await import("../cli/utils/cloudflared.js");
const manager = await import("../cli/tunnel/manager.js");
const { TUNNEL_LIMIT, TUNNEL_DNS } = await import("../cli/config.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calls = () => { try { return fs.readFileSync(CALLS, "utf8").length; } catch { return 0; } };
// The fake is a node script so it can control exactly how its output is cut.
function fakeCloudflared(body) {
  fs.rmSync(CALLS, { force: true });
  fs.writeFileSync(BIN, `#!${process.execPath}\nrequire("fs").appendFileSync(${JSON.stringify(CALLS)}, "x");\nconst err = (s) => process.stderr.write(s);\nconst sleep = (ms) => new Promise((r) => setTimeout(r, ms));\n(async () => {${body}})();\n`, { mode: 0o755 });
}
const T = "2026-12-22T15:46:55Z INF ";
const banner = (host) => `${T}Requesting new quick Tunnel on trycloudflare.com...\n${T}+-----+\n${T}|  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n${T}|  https://${host}      |\n${T}+-----+\n`;
const LIMITED = `${T}Requesting new quick Tunnel on trycloudflare.com...\n2026-12-22T15:48:30Z ERR Error unmarshaling QuickTunnel response: error code: 1015 error="invalid character 'e' looking for beginning of value" status_code="429 Too Many Requests"\nfailed to unmarshal quick Tunnel: invalid character 'e' looking for beginning of value\n`;
const HOST = "word-one-two-three.trycloudflare.com";

function resetGate() { gate.retryTunnelNow(); gate.noteTunnelCreated(); }
// Never killCloudflared() here: it also ends whatever cloudflared a real host has on port 2208.
let live = null;
after(() => { cf.resetRestartCounter(); cf.discardTunnel(live); fs.rmSync(HOME, { recursive: true, force: true }); });

test("the address is found wherever the output is cut", () => {
  const text = banner(HOST);
  for (let i = 0; i <= text.length; i++) {
    const urls = [];
    const r = log.createLineReader((l) => { const u = log.parseQuickTunnelUrl(l); if (u) urls.push(u); });
    r.push(text.slice(0, i)); r.push(text.slice(i)); r.flush();
    assert.deepEqual(urls, [`https://${HOST}`], `cut at ${i}`);
  }
  const one = [];
  const r = log.createLineReader((l) => { const u = log.parseQuickTunnelUrl(l); if (u) one.push(u); });
  for (const c of text) r.push(c);
  assert.deepEqual(one, [`https://${HOST}`], "one character at a time");
});

test("a half-received address is never reported", () => {
  const urls = [];
  const r = log.createLineReader((l) => urls.push(log.parseQuickTunnelUrl(l)));
  r.push(`${T}|  https://word-one`);
  assert.deepEqual(urls, []);
});

test("parsing: api host ignored, CRLF, extra label, metrics port, limit marks", () => {
  assert.equal(log.parseQuickTunnelUrl('Post "https://api.trycloudflare.com/tunnel": timeout'), null);
  assert.equal(log.parseQuickTunnelUrl("https://a.b.trycloudflare.com |"), "https://a.b.trycloudflare.com");
  const lines = []; const r = log.createLineReader((l) => lines.push(l)); r.push("a\r"); r.push("\nb\r\n");
  assert.equal(lines.map((l) => l.trim()).join(), "a,b");
  assert.equal(log.parseMetricsPort(`${T}Starting metrics server on 127.0.0.1:20241/metrics`), 20241);
  assert.equal(log.quickTunnelUrlFromHost("evil.example.com"), null);
  assert.equal(log.quickTunnelUrlFromHost(HOST), `https://${HOST}`);
  assert.ok(log.isRateLimitOutput(LIMITED));
  assert.ok(!log.isRateLimitOutput(banner(HOST)));
});

test("waits grow: about 10, about 20, then 30–60 minutes at random", () => {
  const min = 60000;
  for (const rnd of [0, 0.5, 0.999]) {
    const d = [1, 2, 3, 9].map((s) => gate.rateLimitDelay(s, () => rnd) / min);
    assert.ok(d[0] >= 10 && d[0] <= 12); assert.ok(d[1] >= 20 && d[1] <= 24);
    assert.ok(d[2] >= 30 && d[2] <= 60); assert.ok(d[3] >= 30 && d[3] <= 60);
  }
});

test("real spawn path: address cut mid-word between two writes", async () => {
  const text = banner(HOST); const at = text.indexOf("one-two") + 3;
  fakeCloudflared(`err(${JSON.stringify(text.slice(0, at))}); await sleep(120); err(${JSON.stringify(text.slice(at))}); await sleep(60000);`);
  const r = await cf.spawnQuickTunnel(9);
  assert.equal(r.tunnelUrl, `https://${HOST}`);
  cf.discardTunnel(r.child);
});

test("address missing from the log is read from cloudflared's own metrics port", async () => {
  fakeCloudflared(`const s = require("http").createServer((q, r) => r.end(JSON.stringify({ hostname: "from-metrics.trycloudflare.com" }))).listen(0, "127.0.0.1", () => err("${T}Starting metrics server on 127.0.0.1:" + s.address().port + "/metrics\\n")); await sleep(60000);`);
  const r = await cf.spawnQuickTunnel(9);
  assert.equal(r.tunnelUrl, "https://from-metrics.trycloudflare.com");
  cf.discardTunnel(r.child);
});

test("429/1015 closes the gate for every spawn path and survives a restart", async () => {
  resetGate();
  fakeCloudflared(`err(${JSON.stringify(LIMITED)}); process.exitCode = 1;`);
  const err = await cf.spawnQuickTunnel(9).then(() => null, (e) => e);
  assert.equal(err.code, gate.TUNNEL_RATE_LIMITED);
  assert.ok(err.retryAt - Date.now() > 9 * 60000);
  assert.equal(calls(), 1);
  const again = await cf.spawnQuickTunnel(9).then(() => null, (e) => e);
  assert.equal(again.retryAt, err.retryAt);
  assert.equal(calls(), 1, "cloudflared not started while limited");
  assert.equal(JSON.parse(fs.readFileSync(GATE, "utf8")).until, err.retryAt, "saved to disk");
  assert.equal(gate.rateLimitedUntil(err.retryAt - TUNNEL_LIMIT.longMaxMs - 1000), 0, "clock set back does not lock it out");
});

test("while limited the loop asks nothing; retry-now asks once, success clears the gate", async () => {
  let restarted = null;
  const handler = manager.makeTunnelRestartHandler({ onUrlUpdate: async (u) => { restarted = u; }, setTunnel: (c) => { live = c; } });
  fakeCloudflared(`err(${JSON.stringify(banner(HOST))}); await sleep(60000);`);
  const run = handler(9);
  await sleep(1500);
  assert.equal(calls(), 0);
  assert.equal(gate.retryTunnelNow(), true, "a loop was waiting");
  await run;
  assert.equal(restarted, `https://${HOST}`);
  assert.equal(calls(), 1);
  assert.equal(gate.rateLimitedUntil(), 0);
  assert.equal(JSON.parse(fs.readFileSync(GATE, "utf8")).strikes, 0);
  assert.equal(gate.retryTunnelNow(), false, "nothing waiting any more");
});

test("a tunnel that is already up is not replaced by a second loop", async () => {
  assert.equal(cf.hasLiveTunnel(), true);
  const before = calls();
  await manager.makeTunnelRestartHandler({ onUrlUpdate: () => assert.fail("must not publish"), setTunnel: () => {} })(9);
  assert.equal(calls(), before);
});

test("no DNS yet: the same tunnel is kept and published once it answers", async () => {
  const url = cf.getActiveTunnelUrl(); let probes = 0; const published = []; const before = calls();
  await manager.publishWhenReachable({ child: null, tunnelUrl: url }, {
    onUrlUpdate: async (u) => published.push(u), onReady: async () => {}, intervalMs: 5, probe: async () => ({ ok: ++probes === 20 }),
  });
  assert.deepEqual(published, [url]); assert.equal(probes, 20); assert.equal(calls(), before);
});

test("stop cancels a waiting loop and nothing comes back", async () => {
  cf.resetRestartCounter(); cf.discardTunnel(live); live = null;
  fakeCloudflared(`err(${JSON.stringify(LIMITED)}); process.exitCode = 1;`);
  const run = manager.makeTunnelRestartHandler({ onUrlUpdate: () => assert.fail("must not publish"), setTunnel: () => {} })(9);
  await sleep(700);
  manager.cancelActiveBgTunnel();
  await run;
  assert.equal(calls(), 1);
  resetGate();
});

test("discarded tunnel does not schedule a replacement", async () => {
  let restarts = 0;
  fakeCloudflared(`err(${JSON.stringify(banner(HOST))}); await sleep(60000);`);
  const r = await cf.spawnQuickTunnel(9, null, async () => { restarts++; });
  cf.resetRestartCounter(); cf.discardTunnel(r.child);
  await sleep(2600);
  assert.equal(restarts, 0); assert.equal(calls(), 1);
});

test("unreachable address: kept while the edge holds and DNS may still come, replaced after the grace", () => {
  const v = cf.unreachableVerdict; const [g0, g1] = TUNNEL_DNS.graceMs;
  assert.equal(v({ conns: 1, everReachable: false, ageMs: g0 - 1, giveUps: 0 }), "keep");
  assert.equal(v({ conns: null, everReachable: false, ageMs: 60000, giveUps: 0 }), "keep");
  assert.equal(v({ conns: 1, everReachable: false, ageMs: g0 + 1, giveUps: 0 }), "replace");
  assert.equal(v({ conns: 1, everReachable: false, ageMs: g0 + 1, giveUps: 1 }), "keep");
  assert.equal(v({ conns: 1, everReachable: false, ageMs: g1 + 1, giveUps: 1 }), "replace");
  assert.equal(v({ conns: 0, everReachable: false, ageMs: 60000, giveUps: 0 }), "replace");
  assert.equal(v({ conns: 1, everReachable: true, ageMs: 9e9, giveUps: 0 }), "keep");
  assert.equal(v({ conns: null, everReachable: true, ageMs: 60000, giveUps: 0 }), "replace");
});
