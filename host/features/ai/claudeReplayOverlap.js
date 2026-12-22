import { findTranscript } from "./claudeSessionFile.js";
import { readTranscript } from "./claudeTranscript.js";

// Content blocks the transcript already holds, keyed "<message id>:<block type>".
export function blocksOf(records) {
  const blocks = new Set();
  for (const r of records) {
    const id = r?.type === "assistant" ? r.message?.id : null;
    if (!id) continue;
    for (const item of r.message.content || []) if (item?.type) blocks.add(`${id}:${item.type}`);
  }
  return blocks;
}

function transcriptBlocks(cliSessionId) {
  const file = findTranscript(cliSessionId);
  return file ? blocksOf(readTranscript(file).records) : null;
}

/**
 * A host restart rebuilds the log from the transcript, then re-attaches to the live CLI
 * and replays its output since the old watermark — lines the transcript already turned
 * into events, so the answer showed twice. Returns a predicate: true = skip this line.
 */
export function createReplayOverlapFilter(cliSessionId, adapter, heldBlocks = null) {
  const blocks = heldBlocks ? new Set(heldBlocks) : cliSessionId ? transcriptBlocks(cliSessionId) : null;
  if (!blocks?.size) return null;
  let msgId = null;
  const blockTypes = new Map(); // stream index → block type of the current message
  let skippedText = false;
  return (line) => {
    let d;
    try { d = JSON.parse(line); } catch { return false; }
    if (d?.type === "stream_event") {
      const ev = d.event || {};
      if (ev.type === "message_start") { msgId = ev.message?.id || null; blockTypes.clear(); return false; }
      if (ev.type === "content_block_start") blockTypes.set(ev.index, ev.content_block?.type);
      const type = blockTypes.get(ev.index);
      const known = Boolean(msgId && type && blocks.has(`${msgId}:${type}`));
      if (known && type === "text") skippedText = true;
      return known;
    }
    if (d?.type === "assistant") {
      const id = d.message?.id;
      const items = d.message?.content || [];
      const known = Boolean(id && items.length && items.every((it) => blocks.has(`${id}:${it?.type}`)));
      if (known && items.some((it) => it?.type === "text")) skippedText = true;
      // tool_use rows still register on the adapter so their results find a name.
      if (known) for (const it of items) if (it?.type === "tool_use") adapter.toolCalls?.set(it.id, { name: it.name, input: it.input });
      return known;
    }
    if (d?.type === "result" && skippedText) {
      // The answer was skipped above; without this the result's own text re-emits it.
      if (!adapter.turnStreamedText) adapter.turnStreamedText = String(d.result || " ");
      skippedText = false;
    }
    return false;
  };
}
