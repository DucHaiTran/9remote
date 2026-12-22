// Freeing a port must kill its listener and leave processes connected to it alone.
// Run: node --test host/test/portKill.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn, execSync } from "node:child_process";
import { killListenersSh, killListenersCmd } from "../cli/utils/portKill.js";

const node = (code) => spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "inherit"] });
const firstLine = (c) => new Promise((r) => c.stdout.once("data", (d) => r(String(d).trim())));

test("listener dies, connected client lives", { skip: process.platform === "win32" }, async () => {
  const server = node('const s=require("net").createServer(()=>{}).listen(0,"127.0.0.1",()=>console.log(s.address().port))');
  const port = await firstLine(server);
  const client = node(`const c=require("net").connect(${port},"127.0.0.1",()=>console.log("up"));c.on("error",()=>{});c.on("close",()=>{});setInterval(()=>{},1000)`);
  await firstLine(client);
  const gone = new Promise((r) => server.on("exit", (code, sig) => r(sig)));
  execSync(killListenersSh(port), { stdio: "ignore" });
  assert.equal(await gone, "SIGKILL");
  assert.equal(client.exitCode ?? client.signalCode, null);
  client.kill();
});

test("windows filter keeps only listening rows of that exact port", () => {
  const cmd = killListenersCmd(2208, { inBatch: true });
  const wanted = [...cmd.matchAll(/\/C:"([^"]+)"/g)].map((m) => m[1]);
  const rows = [
    "  TCP    0.0.0.0:2208           0.0.0.0:0              LISTENING       11",
    "  TCP    [::]:2208              [::]:0                 ABHÖREN         11",
    "  TCP    127.0.0.1:2208         127.0.0.1:50000        ESTABLISHED     11",
    "  TCP    127.0.0.1:50000        127.0.0.1:2208         ESTABLISHED     77",
    "  TCP    0.0.0.0:22080          0.0.0.0:0              LISTENING       88",
  ];
  const hit = rows.filter((l) => l.includes(wanted[0]) && (l.includes(wanted[1]) || l.includes(wanted[2])));
  assert.deepEqual(hit, rows.slice(0, 2));
  assert.ok(cmd.includes("%%a") && !killListenersCmd(1).includes("%%a"));
});

test("no unfiltered port kill is left in the CLI", () => {
  for (const f of ["core/lifecycle.js", "utils/updateChecker.js"]) {
    const src = readFileSync(new URL(`../cli/${f}`, import.meta.url), "utf8");
    assert.ok(!/lsof -ti|findstr/.test(src), f);
  }
});
