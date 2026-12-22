// Every read of a Claude transcript the agent needs. Synchronous on purpose: the transcript
// worker runs these, and the few in-process callers only take the bounded ones.
import { CLAUDE_SESSION_ID_RE } from "./constants.js";
import { findTranscriptIn } from "./claudeTranscript.js";
import { missedEvents } from "./aiEventLog.js";
import { forkConversation, listRewindPoints, promptText } from "./claudeRewind.js";
import { compareModes, conversationUsage } from "./claudeUsage.js";
import { blocksOf } from "./claudeReplayOverlap.js";
import { locateTurn, readPage, readTail } from "./transcriptPages.js";

// The id came from a client and is joined into a path, so it is checked first.
const fileOf = (cwd, id) => (cwd && CLAUDE_SESSION_ID_RE.test(String(id)) ? findTranscriptIn(cwd, id) : null);

/** The end of a conversation: its newest events, the harness's state, and where the older pages begin. */
export function tailBundle({ cwd, id, leaf = null }) {
  const file = fileOf(cwd, id);
  if (!file) return { events: null, state: null, blocks: null, older: null };
  const { events, state, records, older } = readTail(file, leaf);
  return { events: events.length ? events : null, state, blocks: [...blocksOf(records)], older };
}

/** What the log behind `probe` missed (null: nothing). An empty log takes the whole tail. */
export function catchUp({ cwd, id, probe }) {
  const { events, older } = tailBundle({ cwd, id });
  const extra = missedEvents(events, probe);
  return extra ? { events: extra, older } : null;
}

const JOBS = {
  tail: tailBundle,
  catchUp,
  // `at`: where the page ends, or the turn it ends before.
  olderPage({ cwd, id, at }) {
    const file = fileOf(cwd, id);
    const from = file && at.turn ? locateTurn(file, at.turn) : at;
    if (!file || !from) return { events: [], older: null };
    const { events, older } = readPage(file, from);
    return { events, older };
  },
  rewindPoints: ({ id }) => listRewindPoints(id),
  usage: ({ id }) => conversationUsage(id),
  promptText: ({ id, messageId }) => promptText(id, messageId),
  usageCompare: ({ id }) => compareModes(id),
  fork: ({ id, before }) => forkConversation(id, before)
};

export const runTranscriptJob = (name, args) => JOBS[name](args);
