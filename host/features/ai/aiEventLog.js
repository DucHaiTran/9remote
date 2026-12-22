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
export function renumber(events, base = 0) {
  return (events || []).map((ev, i) => {
    if (ev.seq === base + i + 1) return ev;
    const next = { ...ev, seq: base + i + 1 };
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

// Task records only the live stream carries.
export const LIVE_TASK_EVENTS = new Set(["task_started", "task_updated", "task_notification", "background_tasks_changed"]);
// The events both a live log and a transcript rebuild hold; the rest exists on one side only.
const SHARED_EVENTS = new Set(["user_message", "delta", "thinking", "tool_start", "tool_result", "diff", "turn_complete"]);
// A live turn's end carries stats the transcript never had.
const matchKey = (ev) => (ev.event === "turn_complete" ? ev.event : `${ev.event}${stableJson(ev.data)}`);
const isChild = (ev) => ev.event === "tool_child" || ev.event === "tool_result_child";

/** Where a log stands: its last prompt, how many shared events follow it, and the last of them. */
export function logProbe(history) {
  const shared = history.filter((ev) => SHARED_EVENTS.has(ev.event));
  const u = shared.findLastIndex((ev) => ev.event === "user_message");
  // Nothing in it the transcript could hold too: the whole tail is news.
  if (u === -1) return shared.length || history.some((ev) => ev.event === "cli_event" && !LIVE_TASK_EVENTS.has(ev.data?.subtype)) ? null : { empty: true };
  const after = shared.slice(u + 1);
  const key = after.length ? matchKey(after.at(-1)) : null;
  return {
    text: shared[u].data?.text ?? "", at: shared[u].data?.at ?? null,
    count: after.length, key, nth: after.filter((ev) => matchKey(ev) === key).length
  };
}

/**
 * The events of a rebuilt log that the log behind `probe` missed, or null: nothing to add, or
 * the two drifted and a reload owns replacing the log.
 */
export function missedEvents(events, probe) {
  if (!events?.length || !probe) return null;
  if (probe.empty) return events;
  const main = events.filter((ev) => !isChild(ev));
  const u = main.findLastIndex((ev) => ev.event === "user_message" && ev.data?.text === probe.text
    && (probe.at == null || ev.data.at == null || ev.data.at === probe.at));
  if (u === -1) return null;
  const sharedAfter = [];
  for (let i = u + 1; i < main.length; i++) if (SHARED_EVENTS.has(main[i].event)) sharedAfter.push(i);
  if (sharedAfter.length <= probe.count) return null;
  let from = u + 1;
  if (probe.key) {
    let left = probe.nth;
    const hit = sharedAfter.find((i) => matchKey(main[i]) === probe.key && --left === 0);
    if (hit === undefined) return null;
    from = hit + 1;
  }
  const extra = main.slice(from);
  const calls = new Set(extra.filter((ev) => ev.event === "tool_start").map((ev) => ev.data?.id));
  for (const ev of events) if (isChild(ev) && calls.has(ev.data?.parentToolUseId)) extra.push(ev);
  return extra.length ? extra : null;
}
