import { PROMPT_OUTLINE } from "../constants";

const ATTACHMENTS_LABEL = "Attached images";

export function clipLine(text, max) {
  const line = String(text || "").replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

// Every prompt in the loaded log, with the first line of prose that answered it.
export function promptEntries(messages, promptChars = PROMPT_OUTLINE.PREVIEW_PROMPT_CHARS) {
  const out = [];
  if (!messages?.length) return out;
  for (const m of messages) {
    if (m.role === "user") {
      const text = m.content?.trim() ? clipLine(m.content, promptChars) : (m.attachments?.length ? ATTACHMENTS_LABEL : "");
      out.push({ id: m.id, prompt: text, reply: null, loaded: true, raw: m.content || "", at: m.at || null });
      continue;
    }
    const last = out[out.length - 1];
    if (last && !last.reply && m.role === "assistant" && m.content?.trim()) {
      last.reply = clipLine(m.content, PROMPT_OUTLINE.PREVIEW_REPLY_CHARS);
    }
  }
  return out;
}

const MATCH_CHARS = 60;
const MATCH_RUN = 3;
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, MATCH_CHARS);

// The host's full prompt list (`points`, oldest first, read from the transcript) joined with
// the prompts the store has loaded — a tail of that list. Loaded prompts keep their store id
// and reply; older ones are `loaded: false` with an `rp:` id until a page brings them in.
export function mergeOutline(points, loaded, promptChars = PROMPT_OUTLINE.PREVIEW_PROMPT_CHARS) {
  if (!points?.length) return loaded;
  if (!loaded.length) return points.map((p, i) => unloadedEntry(p, i, promptChars));
  const keys = points.map((p) => norm(p.text));
  const run = Math.min(MATCH_RUN, loaded.length);
  const want = loaded.slice(0, run).map((e) => norm(e.raw));
  let start = -1;
  for (let j = keys.length - 1; j >= 0 && start < 0; j--) {
    let ok = true;
    // Prompts sent after the host's read sit past its end; they cannot disagree.
    for (let k = 0; k < run && ok && j + k < keys.length; k++) ok = keys[j + k] === want[k];
    if (ok) start = j;
  }
  if (start < 0) return loaded;
  return [...points.slice(0, start).map((p, i) => unloadedEntry(p, i, promptChars)), ...loaded];
}

function unloadedEntry(point, i, promptChars) {
  return { id: `rp:${point.messageId || i}`, prompt: clipLine(point.text, promptChars), reply: null, loaded: false, at: point.at || null };
}
