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
  assert.equal((await transcriptReader.tail({ cwd: CWD, id: "../../../secret" })).events, null);
  assert.equal(await transcriptReader.catchUp({ cwd: CWD, id: "../../../secret", probe: { empty: true } }), null);
  assert.deepEqual((await transcriptReader.olderPage({ cwd: CWD, id: "../../../secret", at: { end: 9, branch: { mode: "all" } } })).events, []);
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

test("a running turn is left to the live stream", async () => {
  const file = write("running", 2);
  const s = session("running");
  append(file, 2);
  s.isTurnRunning = true;
  assert.equal(await s.catchUpFromStore(), false);
});

const pad = "x".repeat(20_000);
const pageAll = async (s, bytes = 32 * 1024) => {
  const seen = [];
  let before = s.history[0].seq;
  for (let i = 0; i < 2000; i++) {
    const { events, hasMore } = await s.olderEvents(before, bytes);
    if (!events.length) break;
    seen.unshift(...events);
    before = events[0].seq;
    if (!hasMore) break;
  }
  return seen;
};
const text = (events) => events.filter((e) => e.event === "user_message").map((e) => e.data.text);
const names = (n) => Array.from({ length: n }, (_, i) => `q${i}`);

test("a long conversation opens on its end and scrolls to its first prompt without a hole", async () => {
  write("long", 600, pad);
  const s = session("long", await prepareRestore("s-long", "claude", CWD, { cliSessionId: "long" }));
  assert.ok(s.history.length < 400, `opened with ${s.history.length} events`);
  assert.equal(s.hasOlder, true);
  const older = await pageAll(s);
  assert.deepEqual(text([...older, ...s.history]), names(600));
  const seqs = [...older, ...s.history].map((e) => e.seq);
  assert.ok(seqs.every((q, i) => i === 0 || q === seqs[i - 1] + 1), "seqs run on across pages");
  assert.ok(seqs[0] > 0);
});

test("a log that shed its head finds the dropped turns in the transcript", async () => {
  const file = write("shed", 300, pad);
  const s = session("shed", await prepareRestore("s-shed", "claude", CWD, { cliSessionId: "shed" }));
  for (let i = 300; i < 2300; i++) {
    fs.appendFileSync(file, turn(i, "y").map((r) => JSON.stringify(r)).join("\n") + "\n");
    s.emitNormalized("user_message", { text: `q${i}` });
    s.emitNormalized("delta", { text: `r${i}y` });
    s.history.push({ seq: ++s.seqCounter, event: "turn_complete", data: { stats: {} } });
  }
  assert.ok(s.history.length <= 5001);
  assert.equal(s.history[0].event, "user_message");
  assert.deepEqual(text([...await pageAll(s), ...s.history]), names(2300));
});

test("a rewound branch stays out of the pages, and turns above a compaction stay in", async () => {
  const lines = Array.from({ length: 400 }, (_, i) => turn(i, pad)).flat();
  // q100…q149 were rewound away: q150 answers a99. q300 follows a compaction, which starts a new chain.
  lines[300].parentUuid = "a99";
  lines[600].parentUuid = null;
  lines.push({ type: "last-prompt", leafUuid: "a399" });
  fs.writeFileSync(path.join(dir, "branch.jsonl"), lines.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const { readTranscript, liveTurns, buildClaudeEvents } = await import("../features/ai/claudeTranscript.js");
  const { records } = readTranscript(path.join(dir, "branch.jsonl"));
  const whole = text(buildClaudeEvents(path.join(dir, "branch.jsonl"), records, liveTurns(records), 1));
  const s = session("branch", await prepareRestore("s-branch", "claude", CWD, { cliSessionId: "branch" }));
  assert.deepEqual(text([...await pageAll(s), ...s.history]), whole);
  assert.deepEqual((await transcriptReader.rewindPoints({ id: "branch" })).map((p) => p.text), whole);
});

test("the index of a rewritten transcript starts over", async () => {
  const file = write("rewrite", 6);
  assert.equal((await transcriptReader.rewindPoints({ id: "rewrite" })).length, 6);
  fs.writeFileSync(file, [...turn(0, "other"), ...turn(1, "z".repeat(5000))].map((r) => JSON.stringify(r)).join("\n") + "\n");
  assert.equal((await transcriptReader.rewindPoints({ id: "rewrite" })).length, 2);
});

test("a large transcript does not hold the event loop", async () => {
  write("big", 400, "x".repeat(100_000));
  const s = new AiSession({ id: "s-big", engine: "claude", cwd: CWD, options: { mock: true } });
  s.cliSessionId = "big";
  // Warm the thread up so its start is not what is measured.
  await transcriptReader.rewindPoints({ id: "same" });
  const lag = monitorEventLoopDelay({ resolution: 5 });
  lag.enable();
  await Promise.all([s.catchUpFromStore(), transcriptReader.rewindPoints({ id: "big" }), transcriptReader.usage({ id: "big" })]);
  lag.disable();
  assert.ok(prompts(s).length > 0);
  assert.ok(lag.max / 1e6 < 100, `event loop held ${Math.round(lag.max / 1e6)} ms`);
});
