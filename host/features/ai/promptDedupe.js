// Client prompt ids already accepted, per session — kept on disk so a Resend after a
// host restart is still recognised as a repeat instead of running the turn twice.
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../lib/constants.js";
import { createLogger } from "../../lib/logger.js";
import { AI_PROMPT_DEDUPE_MAX, AI_PROMPT_DEDUPE_SESSIONS_MAX } from "./constants.js";

const logger = createLogger("ai");
const FILE = path.join(PATHS.STATE, "promptIds.json");

// sessionId → Set of ids (insertion-ordered, capped); Map order = least recently used first.
const seen = load();

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8")) || {};
    return new Map(Object.entries(raw).map(([sid, ids]) => [sid, new Set(Array.isArray(ids) ? ids : [])]));
  } catch {
    return new Map();
  }
}

function save() {
  const out = {};
  for (const [sid, ids] of seen) out[sid] = [...ids];
  try {
    fs.mkdirSync(PATHS.STATE, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(out));
  } catch (err) {
    // Losing the file only weakens dedupe back to in-memory; the prompt itself still runs.
    logger.warn(`[ai] promptIds save failed: ${err.message}`);
  }
}

/** True when this id was already accepted for the session; records it otherwise. */
export function isRepeatPrompt(sessionId, promptId) {
  if (typeof promptId !== "string" || !promptId) return false;
  let ids = seen.get(sessionId);
  if (ids?.has(promptId)) return true;
  if (!ids) ids = new Set();
  seen.delete(sessionId);
  seen.set(sessionId, ids);
  ids.add(promptId);
  if (ids.size > AI_PROMPT_DEDUPE_MAX) ids.delete(ids.values().next().value);
  if (seen.size > AI_PROMPT_DEDUPE_SESSIONS_MAX) seen.delete(seen.keys().next().value);
  save();
  return false;
}

/** The prompt never became a turn — a Resend under the same id must run. */
export function releasePrompt(sessionId, promptId) {
  if (!promptId || !seen.get(sessionId)?.delete(promptId)) return;
  save();
}

/** A destroyed chat keeps no ids. */
export function forgetSession(sessionId) {
  if (seen.delete(sessionId)) save();
}
