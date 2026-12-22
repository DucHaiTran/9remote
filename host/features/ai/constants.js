export const AI_ENGINES = {
  CLAUDE: "claude",
  CODEX: "codex",
  OPENCODE: "opencode",
  ANTIGRAVITY: "antigravity",
  OMP: "omp",
  PI: "pi",
  DEVIN: "devin",
  HERMES: "hermes"
};

// Overridable chat engine binary for testing.
export function claudeBin() {
  return process.env.NREMOTE_CLAUDE_BIN || "claude";
}

// A Claude conversation id as it may appear in a transcript filename.
export const CLAUDE_SESSION_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;

// Claude Code's Code Mode in a chat pane. Headless (-p) honours the opt-in only from the
// --settings flag, and only under an SDK entrypoint — which /resume in the TUI does not list.
export const CLAUDE_CODE_MODE = Object.freeze({
  SETTINGS: JSON.stringify({ env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" } }),
  ENTRYPOINT: "sdk-cli",
  // First record of a conversation started in Code Mode.
  MARKER: "\"type\":\"repl-mode\"",
  HEAD_BYTES: 64 * 1024
});

export const AI_SOCKET_EVENTS = {
  CREATE: "ai:create",
  PEEK_SEQ: "ai:peekSeq",
  PROMPT: "ai:prompt",
  PERMISSION: "ai:permission",
  QUESTION: "ai:question",
  STOP: "ai:stop",
  STOP_TASK: "ai:stopTask",
  RESTART: "ai:restart",
  OPTIONS: "ai:options",
  DESTROY: "ai:destroy",
  LIST: "ai:list",
  REWIND: "ai:rewind",
  FORK: "ai:fork",
  USAGE: "ai:usage",
  USAGE_COMPARE: "ai:usageCompare",
  SINCE: "aiSince",
  FILES: "ai:files",
  DOCTOR: "ai:doctor",
  QUEUE_REMOVE: "ai:queueRemove",
  QUEUE_CLEAR: "ai:queueClear",
  EVENT: "ai:event"
};

// Idle timeout for codex/opencode turns before considering them hung.
export const AI_TURN_IDLE_TIMEOUT_MS = 120000;

// Idle timeout for sub-agents and background shells.
export const AI_ASYNC_IDLE_TIMEOUT_MS = AI_TURN_IDLE_TIMEOUT_MS;

export const AI_PERSIST_DEBOUNCE_MS = 150;

export const AI_PERSIST_STREAM_MS = 1000;

// Max byte budget for replay tail sent over RTC control channel.
export const AI_REPLAY_BYTES = 32 * 1024;

// Budget for task records alongside replay window to stay under 64KB SCTP limit.
export const AI_TASK_RECORDS_BYTES = 8 * 1024;

// Max stretch budget to include incomplete tool calls in replay.
export const AI_REPLAY_WIDEN_BYTES = 48 * 1024;

// Budget for a missing-range patch (aiSince) — twice the replay window; past this the client resyncs whole.
export const AI_SINCE_MAX_BYTES = 64 * 1024;

export const AI_MAX_EVENTS = 5000;
// Recent client prompt ids kept per session so a Resend of a delivered prompt is not run twice.
export const AI_PROMPT_DEDUPE_MAX = 64;
// Sessions whose prompt ids are kept on disk; the least recently prompted drop first.
export const AI_PROMPT_DEDUPE_SESSIONS_MAX = 200;
// A burst of pane mounts rebuilds the log once; each rebuild renumbers it and resets every client.
export const AI_DOOR_REFRESH_COALESCE_MS = 2000;
// How long a create waits for the transcript catch-up before answering from memory (the client gives up at 4 s).
export const AI_DOOR_REFRESH_WAIT_MS = 2500;
// Transcript worker: conversations whose rewind/usage index is kept, its heap cap, and the quiet
// spell after which it is let go.
export const TRANSCRIPT_WORKER = {
  INDEXES_MAX: 64,
  HEAP_MB: 4096,
  IDLE_EXIT_MS: 10 * 60 * 1000
};
// A chat's log is read from the end of its transcript, one page at a time: the first stretch tried,
// how it grows until it holds a prompt and WINDOWS replay windows, and where it stops growing
// (SUSPECT_BYTES: for a turn dropped only because its branch leaves the stretch).
export const TRANSCRIPT_PAGE = {
  START_BYTES: 1024 * 1024,
  GROWTH: 4,
  MAX_BYTES: 32 * 1024 * 1024,
  SUSPECT_BYTES: 4 * 1024 * 1024,
  WINDOWS: 4,
  HEAD_BYTES: 256 * 1024,
  INDEX_CHUNK_BYTES: 4 * 1024 * 1024,
  TURN_SLACK: 3
};
// Seqs of a log whose head is still in the transcript start here, leaving room below for the older pages.
export const AI_TAIL_SEQ_BASE = 1_000_000_000;
// Older pages a chat keeps in memory, and how far past AI_MAX_EVENTS a log someone has scrolled above may grow.
export const AI_OLDER_PAGES_MAX = 4;
export const AI_SHED_HARD_FACTOR = 4;
// Cap on single tool result output to prevent overflowing replay budget.
export const AI_MAX_TOOL_OUTPUT = 16 * 1024;

export const AI_DOCTOR_TIMEOUT_MS = 30000;

// Cache TTL for engine model catalog.
export const AI_MODEL_CACHE_TTL_MS = 30000;

// Daemon-held CLI procs whose chat no longer exists are swept on this cadence;
// the boot sweep runs as soon as the daemon connects.
export const ORPHAN_SWEEP_INTERVAL_MS = 30 * 60 * 1000;

// Conversation CLIs whose process is killed after AI_IDLE_KILL_MS with no
// activity; the next prompt respawns it, resuming the saved conversation.
// Codex rides its persistent app-server: stop() ends the carrier, and the next
// prompt's sendPrompt hold-branch respawns it via thread/resume.
export const IDLE_KILL_ENGINES = new Set([AI_ENGINES.CLAUDE, AI_ENGINES.CODEX, AI_ENGINES.OMP, AI_ENGINES.PI, AI_ENGINES.DEVIN, AI_ENGINES.HERMES]);
export const AI_IDLE_KILL_MS = 30 * 60 * 1000;
export const AI_IDLE_TICK_MS = 60 * 1000;

// A chat owns its daemon proc only while live in memory or with a snapshot
// touched this recently; past it the orphan sweep may reclaim the process
// (a prompt respawns it, resuming the saved conversation).
export const STALE_CHAT_MS = 6 * 60 * 60 * 1000;

// Silence past this cap proves a held turn or permission gate is stuck, not
// working — idle-kill fires anyway (queued prompts and async rows stay exempt).
export const AI_VETO_MAX_MS = 24 * 60 * 60 * 1000;

// A claude CLI reparented to PID 1 (daemon crash, or claude's own subagent-orphan
// upstream bug) is nobody's child — killed in the orphan sweep past this age.
export const ORPHAN_CLAUDE_GRACE_MS = 3 * 60 * 60 * 1000;


// OpenCode's mode IS its agent (build = full access, plan = read-only); the v2
// runner reads only agent permissions, so a session ruleset PATCH would be inert.
export const OPENCODE_MODE_AGENTS = { auto: "build", plan: "plan" };

// Port of the shared `opencode serve` process the adapter manages.
export const OPENCODE_SERVER_PORT = 41998;

// How long after the first turn before reading back the server's own session
// title (the title model runs alongside the turn, like the TUI's does).
export const OPENCODE_TITLE_FETCH_DELAY_MS = 5000;

// The v1 message route never streams the assistant's parts on the event bus, so
// the pane follows the turn by polling the store that route writes.
export const OPENCODE_POLL_MS = 800;
// The v1 prompt call resolves only when the whole agent loop ends.
export const OPENCODE_PROMPT_TIMEOUT_MS = 600000;

// Cap on one prompt's full text sent to the prompt list (the list itself carries 200 chars).
export const REWIND_LABEL_MAX = 200;
export const PROMPT_TEXT_MAX = 100 * 1024;

// Token usage per prompt (claudeUsage.js). Prices are list USD per million INPUT tokens by
// model family; the other kinds are multiples of it (cache write = 5-minute TTL).
export const USAGE_INPUT_USD_PER_MTOK = Object.freeze({ opus: 5, sonnet: 3, haiku: 1 });
export const USAGE_DEFAULT_FAMILY = "opus";
export const USAGE_PRICE_FACTORS = Object.freeze({ input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 });
// The prompt cache lives this long; a prompt sent later re-writes the whole context.
export const USAGE_CACHE_TTL_MS = 5 * 60 * 1000;
// A re-write smaller than this is a normal new-context write, not an expired cache.
export const USAGE_CACHE_EXPIRED_MIN_TOKENS = 20000;
// Tool results carry no token count; text is estimated at this many chars per token.
export const USAGE_CHARS_PER_TOKEN = 4;
export const USAGE_HEAVY_TOOLS_MAX = 5;
export const USAGE_TOOL_LABEL_MAX = 80;
// Code Mode vs normal: the newest transcripts of the project, skipping huge ones.
export const USAGE_COMPARE_MAX_FILES = 30;
export const USAGE_COMPARE_MAX_BYTES = 160 * 1024 * 1024;
