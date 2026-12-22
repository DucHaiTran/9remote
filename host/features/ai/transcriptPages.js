// Reads a Claude transcript backwards, a stretch at a time: opening a chat costs its last
// screens, not the file. A page starts on a record boundary with no tool call split across
// it, and carries what the next older page needs to tell live turns from rewound ones.
import fs from "node:fs";
import { buildClaudeEvents, isTypedTurn, readClaudeSessionStateFromRecords } from "./claudeTranscript.js";
import { capLog } from "./aiEventLog.js";
import { windowBytes } from "./aiEventSlice.js";
import { AI_REPLAY_BYTES, TRANSCRIPT_PAGE } from "./constants.js";

const NEWLINE = 10;

/** The records whose lines lie whole within [start, end), with each one's byte offset. */
export function readRecords(file, start, end) {
  const fd = fs.openSync(file, "r");
  try {
    // One byte more on the left tells a line start from the middle of a line.
    const from = Math.max(0, start - 1);
    const buf = Buffer.allocUnsafe(end - from);
    const read = fs.readSync(fd, buf, 0, buf.length, from);
    const records = [];
    const offsets = [];
    let at = 0;
    if (from > 0 || start > 0) {
      const nl = buf.indexOf(NEWLINE);
      if (nl === -1 || nl >= read) return { records, offsets };
      at = nl + 1;
    }
    while (at < read) {
      const nl = buf.indexOf(NEWLINE, at);
      const stop = nl === -1 || nl > read ? read : nl;
      if (stop > at) {
        // A last line still being written does not parse and is left for the next read.
        try {
          records.push(JSON.parse(buf.toString("utf8", at, stop)));
          offsets.push(from + at);
        } catch {}
      }
      at = stop + 1;
    }
    return { records, offsets };
  } finally {
    fs.closeSync(fd);
  }
}

// Index of the first record from which every tool result finds its call.
function firstWholeTool(records) {
  let first = 0;
  for (;;) {
    const calls = new Set();
    let next = first;
    for (let i = first; i < records.length; i++) {
      const content = records[i]?.message?.content;
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        if (c?.type === "tool_use") calls.add(c.id);
        else if (c?.type === "tool_result" && !calls.has(c.tool_use_id)) next = i + 1;
      }
    }
    if (next === first) return first;
    first = next;
  }
}

/**
 * The leaf rule (claudeTranscript liveTurns) over one stretch of the file, newest stretch first.
 * `branch`: "unknown" — no leaf pointer met yet, "chain" — the live branch enters this stretch at
 * `exit`, "all" — the chain ended (a compaction or the root) and everything older is live.
 * `suspect`: a turn was dropped on the word of a parent this stretch does not hold.
 */
export function cutBranch(records, branch, wholeHead) {
  if (branch.mode === "all") return { live: null, startCut: false, next: branch, suspect: false };
  let pointer = records.length;
  let exit = branch.exit;
  if (branch.mode === "unknown") {
    pointer = records.findLastIndex((r) => r?.type === "last-prompt" && r.leafUuid);
    if (pointer === -1) return { live: null, startCut: false, next: branch, suspect: false };
    exit = records[pointer].leafUuid;
  }
  const at = new Map();
  records.forEach((r, i) => { if (r?.uuid) at.set(r.uuid, i); });
  const onBranch = new Set();
  let firstReached = Infinity;
  let cur = exit;
  while (cur && at.has(cur) && !onBranch.has(cur)) {
    onBranch.add(cur);
    firstReached = Math.min(firstReached, at.get(cur));
    cur = records[at.get(cur)].parentUuid;
  }
  // At the head of the file a parent nobody holds ends the chain like a missing one.
  const open = Boolean(cur) && !wholeHead;
  if (wholeHead && !onBranch.size && branch.mode === "unknown") return { live: null, startCut: false, next: { mode: "all" }, suspect: false };

  const live = new Set();
  let dropped = false;
  let firstTurn = records.length;
  records.forEach((r, i) => {
    if (!r?.uuid || !isTypedTurn(r)) return;
    firstTurn = Math.min(firstTurn, i);
    if (onBranch.has(r.uuid) || i > pointer || (!open && i < firstReached)) live.add(r.uuid);
    else dropped = dropped || i < firstReached;
  });
  // Records ahead of the first turn belong to one the older page holds.
  const startCut = open && firstTurn > 0 && pointer >= firstTurn
    && !records.slice(0, firstTurn).some((r) => r?.uuid && onBranch.has(r.uuid));
  return {
    live, startCut,
    next: open ? { mode: "chain", exit: cur } : { mode: "all" },
    suspect: open && (dropped || startCut)
  };
}

/**
 * One page of rebuilt events ending at byte `end`. Grows until it holds a prompt and enough to
 * draw, up to TRANSCRIPT_PAGE.MAX_BYTES. `older` is where the next page ends, null at the head.
 */
export function readPage(file, { end, branch = { mode: "unknown" } }) {
  for (let span = TRANSCRIPT_PAGE.START_BYTES; ; span *= TRANSCRIPT_PAGE.GROWTH) {
    const from = Math.max(0, end - span);
    const raw = readRecords(file, from, end);
    const first = from === 0 ? 0 : firstWholeTool(raw.records);
    const records = raw.records.slice(first);
    const offsets = raw.offsets.slice(first);
    if (!records.length && from > 0) continue;
    const { live, startCut, next, suspect } = cutBranch(records, branch, from === 0);
    const events = capLog(buildClaudeEvents(file, records, live, 1, startCut) || []);
    const enough = !(suspect && span < TRANSCRIPT_PAGE.SUSPECT_BYTES) && events.some((e) => e.event === "user_message") && windowBytes(events) >= TRANSCRIPT_PAGE.WINDOWS * AI_REPLAY_BYTES;
    if (from > 0 && !enough && span < TRANSCRIPT_PAGE.MAX_BYTES) continue;
    return { events, records, offsets, older: from === 0 ? null : { end: offsets[0], branch: next } };
  }
}

/** The newest page plus the session's own state, which the harness writes at both ends of the file. */
export function readTail(file, leafOverride = null) {
  const { size } = fs.statSync(file);
  // leafOverride: the CLI answered a rewind before flushing its new pointer — read as if it had.
  const branch = leafOverride ? { mode: "chain", exit: leafOverride } : undefined;
  const page = readPage(file, { end: size, branch });
  const head = page.older ? readRecords(file, 0, Math.min(TRANSCRIPT_PAGE.HEAD_BYTES, page.older.end)).records : [];
  return { ...page, state: readClaudeSessionStateFromRecords([...head, ...page.records]) };
}

/** Where the turn `text`, the `fromEnd`-th newest prompt, starts — for a log whose own head was shed. */
export function locateTurn(file, { text, fromEnd }) {
  let page = { end: fs.statSync(file).size, branch: { mode: "unknown" } };
  let seen = 0;
  while (page) {
    const { records, offsets, older } = readPage(file, page);
    const { live } = cutBranch(records, page.branch, !older);
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i];
      if (!r || !isTypedTurn(r) || (live && !live.has(r.uuid))) continue;
      seen++;
      // Live logs and transcripts can disagree by a prompt or two; the words settle it.
      if (seen < fromEnd - TRANSCRIPT_PAGE.TURN_SLACK) continue;
      const [event] = buildClaudeEvents(file, [r], null, 1) || [];
      if (event?.data?.text === text) {
        if (offsets[i] === 0) return null;
        return { end: offsets[i], branch: cutBranch(records.slice(i), page.branch, false).next };
      }
      if (seen > fromEnd + TRANSCRIPT_PAGE.TURN_SLACK) return null;
    }
    page = older;
  }
  return null;
}
