// The prompt outline of a chat: which prompts it lists, and how the host's full list joins
// the loaded tail.
//
// Run: node --import ./test/loader-alias.mjs web/test/aiPromptOutline.test.mjs
import assert from "node:assert/strict";

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};

const { promptEntries, clipLine, mergeOutline } = await import("../features/ai/lib/promptOutline.js");
const { PROMPT_OUTLINE } = await import("../features/ai/constants.js");

test("one entry per prompt, with the first prose that answered it", () => {
  const out = promptEntries([
    { id: "a0", role: "assistant", content: "before any prompt" },
    { id: "u1", role: "user", content: "first  question\nline two" },
    { id: "a1", role: "assistant", content: "", tools: [{}] },
    { id: "a2", role: "assistant", content: "Answer one." },
    { id: "a3", role: "assistant", content: "More." },
    { id: "u2", role: "user", content: "", attachments: [{ isImage: true }] },
  ]);
  assert.deepEqual(out.map(({ id, prompt, reply }) => ({ id, prompt, reply })), [
    { id: "u1", prompt: "first question line two", reply: "Answer one." },
    { id: "u2", prompt: "Attached images", reply: null },
  ]);
});

test("long prompts are clipped to one line", () => {
  const s = clipLine("x".repeat(500), PROMPT_OUTLINE.PREVIEW_PROMPT_CHARS);
  assert.equal(s.length, PROMPT_OUTLINE.PREVIEW_PROMPT_CHARS);
  assert.ok(s.endsWith("…"));
});

test("host prompts above the loaded tail join it, in order", () => {
  const points = ["a", "b", "ok", "c", "ok"].map((text, i) => ({ messageId: `m${i}`, text }));
  const loaded = promptEntries([
    { id: "u1", role: "user", content: "c" },
    { id: "u2", role: "user", content: "ok" },
    { id: "u3", role: "user", content: "sent after the host read" },
  ]);
  const out = mergeOutline(points, loaded);
  assert.deepEqual(out.map((e) => e.id), ["rp:m0", "rp:m1", "rp:m2", "u1", "u2", "u3"]);
  assert.equal(out[0].loaded, false);
  assert.equal(out[3].loaded, true);
});

test("no host list, or no match, keeps the loaded prompts", () => {
  const loaded = promptEntries([{ id: "u1", role: "user", content: "x" }]);
  assert.equal(mergeOutline([], loaded), loaded);
  assert.equal(mergeOutline([{ messageId: "m", text: "other" }], loaded), loaded);
  assert.equal(mergeOutline([{ messageId: "m", text: "p" }], []).length, 1);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
