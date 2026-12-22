// Everything that needs a whole Claude transcript, answered from ONE parse per file version.
// Runs inside the transcript worker; synchronous on purpose.
import { buildBundle, findTranscriptIn, liveTurns, readTranscript, transcriptKey } from "./claudeTranscript.js";
import { findTranscript } from "./claudeSessionFile.js";
import { capLog, missedEvents, renumber } from "./aiEventLog.js";
import { forkConversation, promptText, rewindPointsOf } from "./claudeRewind.js";
import { compareModes, usageAnswerOf } from "./claudeUsage.js";
import { blocksOf } from "./claudeReplayOverlap.js";
import { CLAUDE_SESSION_ID_RE, TRANSCRIPT_WORKER } from "./constants.js";

// file → { key, points, usage, log?, state?, blocks? }, least recently used first.
const digests = new Map();

// The id came from a client: findTranscriptIn joins it into a path, so it is checked first.
const bundleFile = (cwd, id) => (cwd && CLAUDE_SESSION_ID_RE.test(String(id)) ? findTranscriptIn(cwd, id) : null);

function trim() {
  while (digests.size > TRANSCRIPT_WORKER.DIGESTS_MAX) digests.delete(digests.keys().next().value);
  const withLog = [...digests.values()].filter((d) => d.log !== undefined);
  for (const d of withLog.slice(0, Math.max(0, withLog.length - TRANSCRIPT_WORKER.LOGS_MAX))) {
    delete d.log;
    delete d.state;
    delete d.blocks;
  }
}

function digest(file, needLog) {
  const key = transcriptKey(file);
  if (key == null) return null;
  let hit = digests.get(file);
  if (!hit || hit.key !== key || (needLog && hit.log === undefined)) {
    const { records } = readTranscript(file);
    const live = liveTurns(records);
    const { events, state } = buildBundle(file, records, null, 1, live);
    hit = {
      key,
      points: rewindPointsOf(records, live),
      usage: usageAnswerOf(records, live),
      log: events?.length ? renumber(capLog(events)) : null,
      state,
      blocks: [...blocksOf(records)]
    };
  }
  digests.delete(file);
  digests.set(file, hit);
  trim();
  return hit;
}

export const TRANSCRIPT_JOBS = {
  bundle({ cwd, id }) {
    const file = bundleFile(cwd, id);
    const d = file ? digest(file, true) : null;
    return d ? { events: d.log, state: d.state, blocks: d.blocks } : { events: null, state: null, blocks: null };
  },
  missedEvents({ cwd, id, have, anchor }) {
    const file = bundleFile(cwd, id);
    const d = file ? digest(file, true) : null;
    return d ? missedEvents(d.log, have, anchor) : null;
  },
  rewindPoints({ id }) {
    const file = findTranscript(id);
    return file ? digest(file, false)?.points || [] : [];
  },
  usage({ id }) {
    const file = findTranscript(id);
    return file ? digest(file, false)?.usage || null : null;
  },
  promptText: ({ id, messageId }) => promptText(id, messageId),
  usageCompare: ({ id }) => compareModes(id),
  fork: ({ id, before }) => forkConversation(id, before)
};

export function runTranscriptJob(name, args) {
  return TRANSCRIPT_JOBS[name](args);
}

/** Test seam. */
export function clearDigests() { digests.clear(); }
