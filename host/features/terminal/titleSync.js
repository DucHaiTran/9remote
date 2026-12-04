// `/rename` → the 9Remote tab name. A Claude conversation's name lives in its transcript
// as custom-title records (appended by /rename typed in the TUI, sent from the chat pane,
// or pushed by 9Remote's own rename). When the newest one CHANGES for a conversation an
// open terminal or chat holds, the terminal takes that name. Only a change counts: the
// first reading of a conversation is just remembered, so a tab the user named here is not
// overwritten by an older title it never had.
import fs from "fs";
import { getConversation } from "./statusManager.js";
import { globalAiManager } from "../ai/aiManager.js";
import { findTranscript } from "../ai/claudeRewind.js";
import { engineFromAgent } from "./conversationModes.js";
import { TITLE_SYNC, SESSION_NAME_MAX } from "./constants.js";

const seen = new Map(); // conversation id -> { file, size, title }

// The Claude conversation a session holds: the chat pane's CLI session, or the one a
// terminal's hooks/launch line tied it to.
function conversationOf(sessionId) {
  const ai = globalAiManager.getSession(sessionId);
  if (ai?.cliSessionId && (ai.engine || "claude") === "claude") return ai.cliSessionId;
  const conv = getConversation(sessionId);
  if (conv?.id && (engineFromAgent(conv.agent) || conv.agent) === "claude") return conv.id;
  return null;
}

function latestCustomTitle(file, size) {
  const len = Math.min(size, TITLE_SYNC.TAIL_BYTES);
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes("\"custom-title\"")) continue;
      try {
        const rec = JSON.parse(lines[i]);
        if (rec.type === "custom-title" && typeof rec.customTitle === "string") return rec.customTitle.trim();
      } catch {}
    }
  } catch {
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return "";
}

/** Renames tabs whose conversation was renamed; returns [{ sessionId, name }] changed. */
export function syncRenamedTitles(sessions) {
  const changed = [];
  for (const [sessionId, session] of sessions) {
    const convId = conversationOf(sessionId);
    if (!convId) continue;
    let entry = seen.get(convId);
    const file = entry?.file || findTranscript(convId);
    if (!file) continue;
    let size;
    try { size = fs.statSync(file).size; } catch { seen.delete(convId); continue; }
    if (entry && entry.size === size) continue;
    const title = latestCustomTitle(file, size);
    const first = !entry;
    const prevTitle = entry?.title;
    entry = { file, size, title };
    seen.set(convId, entry);
    if (first || !title || title === prevTitle) continue;
    const name = title.length > SESSION_NAME_MAX ? `${title.slice(0, SESSION_NAME_MAX - 1)}…` : title;
    if (name === session.name) continue;
    session.name = name;
    // A name chosen with /rename is a user's choice, not one that follows the chat.
    session.autoNamed = false;
    changed.push({ sessionId, name });
  }
  return changed;
}
