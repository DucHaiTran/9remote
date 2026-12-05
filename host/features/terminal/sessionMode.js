// Switching one terminal between the agent CLI running in it and the chat UI.
// The host owns the switch: it knows the conversation and can move the daemon's AI
// session, neither of which a client may decide on its own.
import fs from "fs";
import os from "os";
import path from "path";
import * as daemonClient from "./ptyDaemonClient.js";
import { globalAiManager } from "../ai/aiManager.js";
import { resumeCommand, deleteAgentSession } from "./agentHistory.js";
import { findTranscript } from "../ai/claudeSessionFile.js";
import { agentById } from "./agentCatalog.js";
import { broadcast } from "../../transport/broadcast.js";
import { createLogger } from "../../lib/logger.js";
import {
  getConversation, getSessionAgent, setSessionAgent, setConversationId, clearConversation
} from "./statusManager.js";
import { MODE, engineFromAgent } from "./conversationModes.js";
import { SESSION_MODE } from "./constants.js";

const logger = createLogger("sessionMode");
// How long a CLI is given to exit before the other surface takes the conversation over:
// in one direction the resume line is typed into the shell, in the other the chat's own
// process binds the same conversation. Both want the old CLI gone first.
const CLI_EXIT_MS = 1200;
// Engines whose CLI is daemon-owned, so the chat UI can drive it. Must list exactly
// the ids the web registry gives a `ui:` entry — an engine missing here is refused a
// switch, one listed without a registry entry renders as a plain terminal.
const UI_ENGINES = new Set(["claude", "codex", "opencode", "antigravity", "omp", "pi", "devin", "hermes"]);
// Whose id a session carries when status has not recorded the surface yet: only the
// chat engines resolve here, and claude is the one every host has.
const FALLBACK_ENGINE = "claude";

const HELD_ELSEWHERE = "This conversation is still open in another Claude process — close it, then switch again";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Every live Claude CLI registers <config>/sessions/<pid>.json naming the conversation it holds.
const claudeSessionsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "sessions");

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

function claudeHolderAlive(convId) {
  const dir = claudeSessionsDir();
  if (!fs.existsSync(dir)) return false;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { continue; }
    if (rec?.sessionId === convId && rec.pid && isAlive(rec.pid)) return true;
  }
  return false;
}

// True once no CLI holds the conversation. Only Claude registers its holders; other engines
// get the old fixed grace. `retryExit` re-sends the exit keys once, midway.
async function waitConversationFree(conv, engine, fallbackMs, retryExit) {
  if (!conv?.id || engine !== "claude") {
    await sleep(fallbackMs);
    return true;
  }
  const start = Date.now();
  let retried = false;
  while (claudeHolderAlive(conv.id)) {
    const elapsed = Date.now() - start;
    if (elapsed >= SESSION_MODE.HOLDER_TIMEOUT_MS) return false;
    if (retryExit && !retried && elapsed >= SESSION_MODE.HOLDER_RETRY_MS) {
      retried = true;
      retryExit();
    }
    await sleep(SESSION_MODE.HOLDER_POLL_MS);
  }
  return true;
}

// Clear line sequence: Esc on Windows (cmd/powershell), Ctrl+E + Ctrl+U on Unix
export const CLEAR_LINE = process.platform === "win32" ? "\x1b" : "\x05\x15";

// The conversation this terminal holds, or the one its live chat session is actually
// running when status has not caught up yet. A terminal switched into the UI records
// its conversation a beat after the click, so status is not the only place to look.
function resolveConversation(sessionId) {
  const conv = getConversation(sessionId);
  if (conv?.id) return conv;
  const aiSession = globalAiManager.getSession(sessionId);
  const id = aiSession?.cliSessionId || aiSession?.threadId;
  return id ? { agent: engineFromAgent(getSessionAgent(sessionId) || aiSession?.engine) || FALLBACK_ENGINE, id } : null;
}

export async function setSessionMode(sessionId, mode, { sessions, io } = {}) {
  const session = sessions?.get(sessionId);
  if (!session) return { success: false, error: "Session not found" };
  if (mode !== MODE.UI && mode !== MODE.TERMINAL) return { success: false, error: "Invalid mode" };
  const conv = resolveConversation(sessionId);

  const current = engineFromAgent(getSessionAgent(sessionId) || conv?.agent || session.agent);
  if (!current || !UI_ENGINES.has(current)) return { success: false, error: `${current || "Session"} has no chat UI` };

  const agentId = mode === MODE.UI ? `${current}-ui` : current;
  if ((session.agent || conv?.agent || "").endsWith("-ui") === (mode === MODE.UI)) {
    logger.debug(`session ${sessionId} already ${mode}`);
    if (conv?.id) setConversationId(sessionId, agentId, conv.id, "resume");
    return { success: true };
  }

  logger.info(`session ${sessionId}: ${mode} ← ${conv?.agent || session.agent} ${conv?.id || "fresh"}`);
  // Into the UI: the TUI must be gone before the chat resumes, or Claude forks a copy.
  if (mode === MODE.UI && !(await enterUi(sessionId, session, conv, current))) {
    logger.warn(`session ${sessionId}: ${conv?.id} still held, staying in terminal`);
    return { success: false, error: HELD_ELSEWHERE };
  }
  // Set the surface first: it clears any conversation belonging to another CLI, and
  // the re-record below is what restores it — under the surface now running it.
  setSessionAgent(sessionId, agentId);
  session.agent = agentId;

  if (mode === MODE.TERMINAL && !(await leaveUi(sessionId, session, conv))) {
    logger.warn(`session ${sessionId}: ${conv?.id} still held, resume line not typed`);
    broadcast(io, "sessionAgentChanged", { sessionId, agent: agentId });
    return { success: false, error: HELD_ELSEWHERE };
  }

  if (conv?.id) {
    setConversationId(sessionId, agentId, conv.id, "resume");
  }

  broadcast(io, "sessionAgentChanged", { sessionId, agent: agentId });
  return { success: true };
}

export function sendTerminalInput(sessionId, session, input) {
  if (session?.daemon && daemonClient.isConnected()) {
    // Fire-and-forget by contract: sendInput returns true/false (send() catches
    // its own write errors), and a session that died between the two exit-Tui
    // writes just yields false — nothing to reject.
    daemonClient.sendInput(sessionId, input);
    return true;
  }
  if (session?.pty) {
    session.pty.write(input);
    return true;
  }
  return false;
}

// Ctrl+C x2 into the PTY — how the TUI exits. Two separate writes, not one:
// omp's key matcher reads a whole chunk and demands exactly one byte, so a
// single "\x03\x03" write matches nothing and its TUI never exits.
function exitTui(sessionId, session) {
  const sent = sendTerminalInput(sessionId, session, "\x03");
  if (sent) setTimeout(() => sendTerminalInput(sessionId, session, "\x03"), 200);
  return sent;
}

// The chat's own CLI, which the daemon runs as a managed process. Stopping it is a
// route on the daemon, not on this agent: the process outlives an agent restart, while
// globalAiManager's registry does not — a stale map makes destroySession a silent no-op
// and leaves the CLI holding the conversation. procId is the session id (aiSession).
async function stopChatCli(sessionId) {
  globalAiManager.destroySession(sessionId);
  if (!daemonClient.isConnected()) return;
  await daemonClient.procStop(sessionId).catch(() => {});
}

// Terminal → chat UI. The TUI in the PTY holds the conversation the chat is about to
// resume, so it exits first; the shell, the tab and the session itself all stay.
async function enterUi(sessionId, session, conv, engine) {
  await stopChatCli(sessionId);
  if (exitTui(sessionId, session)) logger.debug(`session ${sessionId} → ui, TUI exiting`);
  return waitConversationFree(conv, engine, SESSION_MODE.UI_FALLBACK_MS, () => exitTui(sessionId, session));
}

// Double-quoted so spaces survive; escape what a double-quoted string still reads.
function shellQuote(p) {
  return `"${p.replace(/(["\\$`])/g, "\\$1")}"`;
}

async function leaveUi(sessionId, session, conv) {
  // Leaving the UI would strand a CLI process on the host holding this conversation
  // while a second one resumes it.
  // Grab the chat's dir before its CLI dies: the resume line must run there, not
  // wherever the idle shell beneath happens to sit.
  const chatCwd = globalAiManager.getSession(sessionId)?.cwd || null;
  await stopChatCli(sessionId);
  const engine = engineFromAgent(conv?.agent || session.agent);
  const line = conv?.id
    ? resumeCommand(engine, conv.id, true)
    : (agentById(engine)?.cmd || engine);
  if (!line) return true;
  exitTui(sessionId, session);
  // The second exit key lands 200ms later; a line typed before it would be cancelled.
  await sleep(SESSION_MODE.EXIT_KEYS_SETTLE_MS);
  if (!(await waitConversationFree(conv, engine, CLI_EXIT_MS))) return false;
  // Align the shell with the chat's dir when the two drifted apart (chat in a
  // worktree, shell at the workspace root), then hand the conversation over.
  // ponytail: `&&` is a parse error in PowerShell 5, so Windows keeps the old
  // one-line behavior; revisit when a Windows user hits a worktree drift.
  const needsCd = process.platform !== "win32" && chatCwd && session.cwd && chatCwd !== session.cwd;
  const full = needsCd ? `cd ${shellQuote(chatCwd)} && ${line}` : line;
  // Clear any leaked terminal responses or dirty chars on the prompt
  sendTerminalInput(sessionId, session, `${CLEAR_LINE}${full}\r`);
  logger.debug(`session ${sessionId} → terminal (${engine} ${conv?.id || "fresh"})`);
  return true;
}

// "Delete history and close": the CLI holding the conversation exits first (a live one
// would write the transcript straight back), then the transcript goes. A chat tab's own
// CLI is stopped; a terminal's TUI gets the exit keys and its shell stays.
export async function deleteSessionConversation(sessionId, { sessions } = {}) {
  const session = sessions?.get(sessionId);
  const ai = globalAiManager.getSession(sessionId);
  if (!session && !ai) return { success: false, error: "Session not found" };
  const conv = resolveConversation(sessionId);
  const surface = getSessionAgent(sessionId) || session?.agent || conv?.agent || "";
  const isUi = Boolean(ai) || surface.endsWith("-ui");
  const engine = engineFromAgent(conv?.agent || surface) || null;
  const cwd = ai?.cwd || session?.cwd || session?.workspacePath || null;

  if (isUi) await stopChatCli(sessionId);
  else exitTui(sessionId, session);
  if (!conv?.id) return { success: true, deleted: false, ui: isUi };

  await sleep(SESSION_MODE.EXIT_KEYS_SETTLE_MS);
  const retry = isUi ? null : () => exitTui(sessionId, session);
  if (!(await waitConversationFree(conv, engine, SESSION_MODE.UI_FALLBACK_MS, retry))) {
    return { success: false, error: HELD_ELSEWHERE };
  }
  clearConversation(sessionId);
  const knownPath = engine === "claude" ? findTranscript(conv.id) : null;
  const deleted = engine ? await deleteAgentSession({ agent: engine, sessionId: conv.id, cwd, knownPath }) : false;
  logger.info(`session ${sessionId}: deleted ${engine} conversation ${conv.id} (${deleted ? "removed" : "no file"})`);
  return { success: true, deleted, ui: isUi };
}
