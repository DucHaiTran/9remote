// Older messages are mounted a few per frame: a whole page in one commit freezes the scroll.
import { countMessagesByBudget } from "./messageWindow";

// Rendered text added per frame; small enough to fit one short frame on a phone.
export const MOUNT_STEP_BYTES = 4 * 1024;

/** Index the mounted list starts at: `fromId` while it is still above the goal, else the goal. */
export function mountIndex(messages, fromId, goal) {
  if (fromId == null) return goal;
  return Math.max(goal, messages.findIndex((m) => m.id === fromId));
}

/** The next, older index to mount from, never past the goal. */
export function nextMountIndex(messages, index, goal, stepBytes = MOUNT_STEP_BYTES) {
  return Math.max(goal, countMessagesByBudget(messages, stepBytes, index, 1));
}

/**
 * Split messages into turns. A turn keeps the key it was first drawn with when older messages of
 * the same turn arrive above it, so React extends it instead of drawing it all again.
 * `prevKeys` maps a turn's first message id to its key; the returned `keys` replaces it.
 */
export function groupTurns(messages, prevKeys = new Map()) {
  const turns = [];
  for (const m of messages) {
    if (m.role === "user" || turns.length === 0) turns.push({ messages: [m] });
    else turns[turns.length - 1].messages.push(m);
  }
  const keys = new Map();
  const used = new Set();
  for (const turn of turns) {
    const first = turn.messages[0].id;
    const known = turn.messages.find((m) => prevKeys.has(m.id));
    const kept = known && prevKeys.get(known.id);
    turn.key = kept == null || used.has(kept) ? first : kept;
    used.add(turn.key);
    keys.set(first, turn.key);
  }
  return { turns, keys };
}
