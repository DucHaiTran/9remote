// Loading a screen's code on demand: one reload when a deploy removed the file, retries when
// the network dropped, and neither while nobody is waiting for the screen.
// Run: node --import ./test/loader-alias.mjs test/panelLoader.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { classifyLoadError, createPanelLoader, PANEL_RETRY_DELAYS_MS } from "../shared/lib/panelLoader.js";
import { hasUnsavedEdits, holdUnsavedEdits } from "../shared/lib/unsavedEdits.js";

const Panel = () => null;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const chunkError = () => Object.assign(new Error("chunk"), { name: "ChunkLoadError", request: "/_next/a.js" });

function setup({ results, kind = "network", claims = [true, false], unsaved = false }) {
  const log = { loads: 0, reloads: 0, timers: [] };
  const loader = createPanelLoader(async () => {
    const r = results[Math.min(log.loads++, results.length - 1)];
    if (r instanceof Error) throw r;
    return { default: r };
  }, {
    classify: async () => kind,
    claim: () => claims.shift() ?? false,
    reload: async () => { log.reloads++; },
    unsaved: () => unsaved,
    setTimer: (fn, ms) => log.timers.push({ fn, ms }),
    clearTimer: () => {}
  });
  return { loader, log };
}

test("a dropped network retries until the code arrives", async () => {
  const { loader, log } = setup({ results: [chunkError(), chunkError(), Panel] });
  loader.subscribe(() => {});
  await loader.start();
  assert.equal(loader.status(), "failed");
  await log.timers[0].fn();
  await log.timers[1].fn();
  assert.deepEqual(log.timers.map((t) => t.ms), PANEL_RETRY_DELAYS_MS.slice(0, 2));
  assert.equal(loader.component(), Panel);
  assert.equal(log.reloads, 0);
});

test("a file removed by a deploy reloads once, then waits for the user", async () => {
  const { loader, log } = setup({ results: [chunkError()], kind: "gone" });
  loader.subscribe(() => {});
  await loader.start();
  await loader.start();
  assert.equal(log.reloads, 1);
  assert.equal(loader.status(), "stale");
  assert.equal(log.timers.length, 0);
});

test("unsaved edits stop the automatic reload", async () => {
  const { loader, log } = setup({ results: [chunkError()], kind: "gone", unsaved: true });
  loader.subscribe(() => {});
  await loader.start();
  assert.equal(log.reloads, 0);
  assert.equal(loader.status(), "stale");
});

test("a background fetch neither reloads nor retries, and the screen can still load later", async () => {
  const { loader, log } = setup({ results: [chunkError(), Panel], kind: "gone" });
  await loader.start();
  assert.deepEqual([loader.status(), log.reloads, log.timers.length], ["idle", 0, 0]);
  loader.subscribe(() => {});
  await loader.start();
  assert.equal(loader.status(), "ready");
});

test("concurrent requests share one load", async () => {
  const { loader, log } = setup({ results: [Panel] });
  await Promise.all([loader.start(), loader.start()]);
  await loader.start();
  assert.equal(log.loads, 1);
});

test("leaving the screen stops the retry", async () => {
  const { loader } = setup({ results: [chunkError()] });
  const leave = loader.subscribe(() => {});
  await loader.start();
  leave();
  await tick();
  assert.equal(loader.status(), "idle");
});

test("errors are told apart by asking for the file again", async () => {
  const answer = (status, type) => async () => new Response("x", { status, headers: { "content-type": type } });
  const e = chunkError();
  assert.equal(await classifyLoadError(e, answer(404, "text/plain")), "gone");
  assert.equal(await classifyLoadError(e, answer(200, "text/html")), "gone");
  assert.equal(await classifyLoadError(e, answer(200, "text/javascript")), "network");
  assert.equal(await classifyLoadError(e, answer(503, "text/html")), "network");
  assert.equal(await classifyLoadError(e, async () => { throw new TypeError("offline"); }), "network");
  assert.equal(await classifyLoadError(new TypeError("x is undefined")), "broken");
});

test("unsaved edits are counted per editor and released once", () => {
  const a = holdUnsavedEdits();
  const b = holdUnsavedEdits();
  a(); a();
  assert.equal(hasUnsavedEdits(), true);
  b();
  assert.equal(hasUnsavedEdits(), false);
});
