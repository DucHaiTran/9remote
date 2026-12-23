// Older messages are mounted a few per frame, and turns already drawn stay the same element.
// Run: node --import ./test/loader-alias.mjs test/aiMountSteps.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { groupTurns, mountIndex, nextMountIndex, MOUNT_STEP_BYTES } from "../features/ai/lib/mountSteps.js";
import { buildTurnRows, splitTurnBlocks } from "../features/ai/lib/turnRows.js";

const msg = (id, role = "assistant", size = 1000) => ({ id, role, content: "x".repeat(size) });
const log = Array.from({ length: 60 }, (_, i) => msg(`m${i}`, i % 10 === 0 ? "user" : "assistant"));
const keysOf = (r) => r.turns.map((t) => t.key);

test("steps climb to the goal and never pass it", () => {
  let index = 40;
  const seen = [];
  while (index > 5) { const next = nextMountIndex(log, index, 5); assert.ok(next < index); seen.push(index - next); index = next; }
  assert.equal(index, 5);
  assert.ok(Math.max(...seen) <= Math.ceil(MOUNT_STEP_BYTES / 1000));
});

test("a message larger than a step still moves the list by one", () => {
  const big = [msg("a"), msg("b", "assistant", MOUNT_STEP_BYTES * 5), msg("c")];
  assert.equal(nextMountIndex(big, 2, 0), 1);
});

test("the mark holds while above the goal; gone or passed means the goal", () => {
  assert.equal(mountIndex(log, "m40", 5), 40);
  assert.equal(mountIndex(log, "m3", 5), 5);
  assert.equal(mountIndex(log, "rebuilt", 5), 5);
  assert.equal(mountIndex(log, null, 5), 5);
});

test("a turn entered mid-way keeps its key while its older messages and prompt arrive", () => {
  const a = groupTurns(log.slice(35));
  const b = groupTurns(log.slice(32), a.keys);
  const c = groupTurns(log.slice(30), b.keys);
  const d = groupTurns(log.slice(24), c.keys);
  assert.deepEqual(keysOf(b), keysOf(a));
  assert.deepEqual(keysOf(c), keysOf(a));
  assert.deepEqual(keysOf(d).slice(1), keysOf(a));
});

test("keys stay unique across appends, trims and a rebuilt log", () => {
  let { keys } = groupTurns(log.slice(35));
  for (const slice of [log.slice(33), log.slice(20), log.slice(45), [...log].reverse(), log]) {
    const r = groupTurns(slice, keys);
    assert.equal(new Set(keysOf(r)).size, r.turns.length);
    keys = r.keys;
  }
});

test("rows of a turn keep their keys when older rows arrive above", () => {
  const step = (id) => ({ id, role: "assistant", content: "", tools: [{ id: `${id}-tool`, name: "Read", input: {} }] });
  const turn = [msg("a"), step("b"), step("c"), msg("d"), step("e"), msg("f")];
  const keys = (from) => splitTurnBlocks(buildTurnRows(turn.slice(from))).map((b) => b.key);
  assert.deepEqual(keys(0).slice(2), keys(3).slice(0));
  assert.equal(new Set(keys(0)).size, keys(0).length);
});
