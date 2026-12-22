// What the rewind list and the token view need of a whole transcript, kept small and extended
// by the bytes appended since the last ask instead of read again from the start.
import fs from "node:fs";
import { isTypedTurn, liveTurns, textOf } from "./claudeTranscript.js";
import { createUsageReader } from "./claudeUsage.js";
import { REWIND_LABEL_MAX, TRANSCRIPT_PAGE, TRANSCRIPT_WORKER } from "./constants.js";

const NEWLINE = 10;
const PRINT_BYTES = 256;

/** Feeds each whole-line record within [from, size) to `fn`; returns the offset after the last one. */
export function forEachRecord(file, from, size, fn) {
  const fd = fs.openSync(file, "r");
  try {
    let done = from;
    let rest = Buffer.alloc(0);
    for (let at = from; at < size;) {
      const chunk = Buffer.allocUnsafe(Math.min(TRANSCRIPT_PAGE.INDEX_CHUNK_BYTES, size - at));
      const read = fs.readSync(fd, chunk, 0, chunk.length, at);
      if (!read) break;
      at += read;
      const buf = rest.length ? Buffer.concat([rest, chunk.subarray(0, read)]) : chunk.subarray(0, read);
      let start = 0;
      for (let nl = buf.indexOf(NEWLINE); nl !== -1; nl = buf.indexOf(NEWLINE, start)) {
        if (nl > start) {
          let record = null;
          try { record = JSON.parse(buf.toString("utf8", start, nl)); } catch {}
          if (record) fn(record);
        }
        start = nl + 1;
      }
      done += start;
      rest = buf.subarray(start);
    }
    // A last line without its newline is a record once it parses, else a write still landing.
    if (rest.length) {
      let record = null;
      try { record = JSON.parse(rest.toString("utf8")); } catch {}
      if (record) { fn(record); done += rest.length; }
    }
    return done;
  } finally {
    fs.closeSync(fd);
  }
}

// The bytes at both ends of what was read: unchanged means the file only grew.
function printOf(file, offset) {
  const fd = fs.openSync(file, "r");
  try {
    const len = Math.min(PRINT_BYTES, offset);
    const buf = Buffer.alloc(len * 2);
    fs.readSync(fd, buf, 0, len, 0);
    fs.readSync(fd, buf, len, len, offset - len);
    return buf.toString("latin1");
  } finally {
    fs.closeSync(fd);
  }
}

function createIndex(file) {
  // Just enough of every record for the leaf rule: who its parent is and whether it was typed.
  const chain = [];
  const points = new Map();
  const usageReader = createUsageReader();
  let offset = 0;
  let print = "";
  let stamp = "";

  const push = (r) => {
    usageReader.push(r);
    if (r.type === "last-prompt" && r.leafUuid) chain.push({ type: "last-prompt", leafUuid: r.leafUuid });
    if (!r.uuid) return;
    const typed = isTypedTurn(r);
    // liveTurns applies isTypedTurn itself, so a typed turn is kept in the shape that passes it.
    chain.push(typed ? { uuid: r.uuid, parentUuid: r.parentUuid, type: "user", message: { content: "." } } : { uuid: r.uuid, parentUuid: r.parentUuid });
    if (!typed) return;
    points.set(r.uuid, {
      messageId: r.uuid,
      text: textOf(r).slice(0, REWIND_LABEL_MAX),
      at: r.timestamp ? Date.parse(r.timestamp) || null : null,
      createdAt: r.timestamp || null
    });
  };

  return {
    /** false when the file is not the one indexed so far with more at its end. */
    extend() {
      const { size, mtimeMs } = fs.statSync(file);
      const next = `${size}:${mtimeMs}`;
      if (next === stamp) return true;
      if (stamp && (size < offset || printOf(file, offset) !== print)) return false;
      offset = forEachRecord(file, offset, size, push);
      print = printOf(file, offset);
      stamp = next;
      return true;
    },
    points() {
      const live = liveTurns(chain);
      return [...points.values()].filter((p) => !live || live.has(p.messageId));
    },
    usage: () => usageReader.answer(liveTurns(chain))
  };
}

const indexes = new Map();

/** The up-to-date index of a transcript. */
export function indexOf(file) {
  let index = indexes.get(file);
  indexes.delete(file);
  if (!index?.extend()) {
    index = createIndex(file);
    index.extend();
  }
  indexes.set(file, index);
  if (indexes.size > TRANSCRIPT_WORKER.INDEXES_MAX) indexes.delete(indexes.keys().next().value);
  return index;
}
