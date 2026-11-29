// One OS clipboard poller per process, shared by every socket (2-way sync + remote desktop).
// It runs only while someone is subscribed, so N sockets cost one read per interval, not N.
import { CLIPBOARD } from "./constants.js";
import { readClipboardIfChanged } from "./clipboardSystem.js";
import { createLogger } from "./logger.js";

const logger = createLogger("clipboard");

const subscribers = new Set();
let timer = null;
let inFlight = false;
let lastSeq = null;
let current; // undefined until the first successful read

async function tick() {
  if (inFlight) return;
  inFlight = true;
  try {
    const result = await readClipboardIfChanged(lastSeq);
    if (result.unchanged) return;
    lastSeq = result.seq;
    if (result.text === current) return;
    current = result.text;
    for (const fn of [...subscribers]) fn(current);
  } catch (e) {
    // Transient (clipboard held by another app, tool missing) — the next tick retries.
    logger.debug(`clipboard read skipped: ${e.message}`);
  } finally {
    inFlight = false;
  }
}

/**
 * Get the clipboard text now (once known) and on every change.
 * The first call to `fn` is the current content — use it as the baseline.
 * @param {(text: string) => void} fn
 * @returns {() => void} unsubscribe
 */
export function subscribeClipboard(fn) {
  subscribers.add(fn);
  logger.debug(`clipboard watcher subscribers: ${subscribers.size}`);
  if (current !== undefined) fn(current);
  if (!timer) {
    timer = setInterval(tick, CLIPBOARD.pollIntervalMs);
    tick();
  }
  return () => {
    if (!subscribers.delete(fn)) return;
    logger.debug(`clipboard watcher subscribers: ${subscribers.size}`);
    if (subscribers.size) return;
    clearInterval(timer);
    timer = null;
    lastSeq = null;
    current = undefined;
  };
}
