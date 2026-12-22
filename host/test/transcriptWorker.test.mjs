import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tw-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.NREMOTE_HOME = path.join(home, "nr");
const CWD = "/tmp/proj";
const dir = path.join(home, ".claude", "projects", "-tmp-proj");
fs.mkdirSync(dir, { recursive: true });

const { transcriptReader, stopTranscriptWorker } = await import("../features/ai/transcriptReader.js");
const { listRewindPoints } = await import("../features/ai/claudeRewind.js");
const { conversationUsage } = await import("../features/ai/claudeUsage.js");
const { AiSession, prepareRestore } = await import("../features/ai/aiSession.js");

after(async () => { await stopTranscriptWorker(); fs.rmSync(home, { recursive: true, force: true }); });

const turn = (i, pad = "") => [
  { type: "user", uuid: `u${i}`, parentUuid: i ? `a${i - 1}` : null, timestamp: new Date(1e12 + i * 1000).toISOString(), message: { role: "user", content: `q${i}` } },
  { type: "assistant", uuid: `a${i}`, parentUuid: `u${i}`, message: { id: `m${i}`, model: "claude-opus", stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 7 }, content: [{ type: "text", text: `r${i}${pad}` }] } }
];
const write = (id, turns, pad) => {
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, Array.from({ length: turns }, (_, i) => turn(i, pad)).flat().map((r) => JSON.stringify(r)).join("\n") + "\n");
  return file;
};
const append = (file, i) => fs.appendFileSync(file, turn(i).map((r) => JSON.stringify(r)).join("\n") + "\n");
const session = (id, restored = null) => new AiSession({ id: `s-${id}`, engine: "claude", cwd: CWD, options: { mock: true, cliSessionId: id }, restored });
const prompts = (s) => s.history.filter((e) => e.event === "user_message").map((e) => e.data.text);

test("the worker answers what the in-process readers answer", async () => {
  write("same", 4);
  assert.deepEqual(await transcriptReader.rewindPoints({ id: "same" }), listRewindPoints("same"));
  assert.deepEqual(await transcriptReader.usage({ id: "same" }), conversationUsage("same"));
  assert.equal(await transcriptReader.promptText({ id: "same", messageId: "u2" }), "q2");
});

test("an appended turn is seen by the next ask", async () => {
  const file = write("grow", 2);
  assert.equal((await transcriptReader.rewindPoints({ id: "grow" })).length, 2);
  append(file, 2);
  assert.equal((await transcriptReader.rewindPoints({ id: "grow" })).length, 3);
});

test("identical asks in flight share one answer", async () => {
  write("shared", 2);
  assert.equal(transcriptReader.usage({ id: "shared" }), transcriptReader.usage({ id: "shared" }));
});

test("an id that leaves the projects dir reads nothing", async () => {
  fs.writeFileSync(path.join(home, "secret.jsonl"), JSON.stringify(turn(0)[0]) + "\n");
  const { events } = await transcriptReader.bundle({ cwd: CWD, id: "../../../secret" });
  assert.equal(events, null);
  assert.equal(await transcriptReader.missedEvents({ cwd: CWD, id: "../../../secret", have: 0, anchor: null }), null);
});

test("a prepared restore builds the same log as the constructor's own read", async () => {
  write("restore", 5);
  const restored = await prepareRestore("s-restore", "claude", CWD, { cliSessionId: "restore" });
  const strip = (s) => s.history.map(({ seq, event, data }) => ({ seq, event, data }));
  assert.deepEqual(strip(session("restore", restored)), strip(session("restore")));
  assert.ok(restored.blocks.includes("m4:text"));
});

test("catch-up appends only the missed turn, with fresh seqs in the same epoch", async () => {
  const file = write("miss", 3);
  const s = session("miss");
  // Memory stopped mid-answer: every turn-end looks alike, so the anchor is the reply before it.
  s.history.pop();
  s.seqCounter -= 1;
  const { logEpoch } = s;
  const before = s.history.length;
  append(file, 3);
  assert.equal(await s.catchUpFromStore(), true);
  assert.deepEqual(prompts(s), ["q0", "q1", "q2", "q3"]);
  assert.equal(s.logEpoch, logEpoch);
  assert.deepEqual(s.history.slice(before).map((e) => e.seq), s.history.slice(before).map((_, i) => before + i + 1));
  assert.equal(await s.catchUpFromStore(), false);
});

test("a live event during the read wins over the stale answer", async () => {
  const file = write("race", 3);
  const s = session("race");
  append(file, 3);
  const pending = s.catchUpFromStore();
  s.emitNormalized("user_message", { text: "live" });
  assert.equal(await pending, false);
  assert.deepEqual(prompts(s), ["q0", "q1", "q2", "live"]);
});

test("a large transcript does not hold the event loop", async () => {
  write("big", 400, "x".repeat(100_000));
  const s = session("miss");
  s.cliSessionId = "big";
  s.history = [];
  // Warm the thread up so its start is not what is measured.
  await transcriptReader.rewindPoints({ id: "same" });
  const lag = monitorEventLoopDelay({ resolution: 5 });
  lag.enable();
  await Promise.all([s.catchUpFromStore(), transcriptReader.rewindPoints({ id: "big" }), transcriptReader.usage({ id: "big" })]);
  lag.disable();
  assert.equal(prompts(s).length, 400);
  assert.ok(lag.max / 1e6 < 100, `event loop held ${Math.round(lag.max / 1e6)} ms`);
});
