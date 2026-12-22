// Pure helpers over a chat's event log, shared by the live session and the transcript worker.
import { AI_MAX_TOOL_OUTPUT } from "./constants.js";

// Order-insensitive JSON for comparing two logs — a transcript rebuild can re-key
// objects whose content is identical, and a false "changed" reset every reader for nothing.
export const stableJson = (v) => {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(",")}}`;
};

// Cap what ONE event contributes — a replay window is one wire frame, so a single unbounded payload costs the client its history. Copy-on-write so per-token deltas allocate nothing.
function capDeep(value) {
  if (typeof value === "string") {
    return value.length > AI_MAX_TOOL_OUTPUT ? `${value.slice(0, AI_MAX_TOOL_OUTPUT)}\n… [truncated]` : value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const next = capDeep(v);
      if (next !== v) changed = true;
      return next;
    });
    return changed ? out : value;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const out = {};
    for (const k of Object.keys(value)) {
      const next = capDeep(value[k]);
      if (next !== value[k]) changed = true;
      out[k] = next;
    }
    return changed ? out : value;
  }
  return value;
}

// Drop `rendered` and `attachment.snippet`: the pane never reads them and together they were 30% of a real log.
function slimAttachment(record) {
  if (!record?.attachment) return record;
  // A hook's command/stdout feeds the model, not the reader: live it is ~3.7KB where a
  // transcript rebuild keeps ~160B, and a tool-heavy turn crowded its own answer out of
  // the replay window. SessionStart's content is the one hook a pane draws.
  const att = record.attachment;
  if (att.type === "hook_success" && att.hookEvent !== "SessionStart") {
    const { command, stdout, stderr, content, ...rest } = att;
    record = { ...record, attachment: rest };
  }
  if (record.rendered === undefined && record.attachment.snippet === undefined) return record;
  const { rendered, attachment, ...rest } = record;
  if (attachment.snippet === undefined) return { ...rest, attachment };
  const { snippet, ...body } = attachment;
  return { ...rest, attachment: body };
}

// The one door every event takes into the log, so snapshot-loaded events are capped too; the skip list is a perf guard only.
export function capEvent(event, data) {
  if (!data) return data;
  // Metadata the client renders as-is; nothing in it is a payload worth truncating.
  if (event === "init" || event === "options_changed" || event === "stats") return data;
  if (event === "cli_event" && data.type === "attachment") {
    const record = slimAttachment(data.record);
    return record === data.record ? data : { ...data, record };
  }
  return capDeep(data);
}

// Snapshot seqs can repeat or run backwards; the client's scroll-up stops at the first one, so renumber on load.
export function renumber(events) {
  return (events || []).map((ev, i) => {
    if (ev.seq === i + 1) return ev;
    const next = { ...ev, seq: i + 1 };
    // A merged stream record's run position indexes the numbering that just ended —
    // unknown now, so force the client's overlap check to treat it as straddling.
    if (next._fromSeq != null) next._fromSeq = 0;
    return next;
  });
}

// Idempotent cap over snapshot-loaded events whose payloads predate capEvent.
export function capLog(events) {
  return (events || []).map((ev) => {
    const data = capEvent(ev.event, ev.data);
    return data === ev.data ? ev : { ...ev, data };
  });
}

/** What an event is matched by across two readings of one conversation. */
export const eventAnchor = (ev) => (ev ? { event: ev.event, sig: stableJson(ev.data) } : null);

/**
 * The events of a rebuilt `log` that a session holding `have` events ending at `anchor` missed.
 * null: nothing to add — the log is not longer, or the two drifted and a reload owns replacing it.
 */
export function missedEvents(log, have, anchor) {
  if (!log || log.length <= have) return null;
  if (!anchor) return log;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].event === anchor.event && stableJson(log[i].data) === anchor.sig) {
      const extra = log.slice(i + 1);
      return extra.length ? extra : null;
    }
  }
  return null;
}
