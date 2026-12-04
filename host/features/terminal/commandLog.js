// Recent shell commands per terminal, for the phone's command-history key: the lines
// typed into each session (newest first), plus the host's own shell history file.
import fs from "fs";
import os from "os";
import path from "path";
import { PATHS } from "../../lib/constants.js";
import { writeJsonAtomic } from "../../lib/atomicFile.js";
import { COMMAND_LOG } from "./constants.js";

const LOG_FILE = path.join(PATHS.STATE, "commandLog.json");
let log = null; // sessionId -> [command, …] newest first
let saveTimer = null;

function load() {
  if (log) return log;
  try { log = JSON.parse(fs.readFileSync(LOG_FILE, "utf8")) || {}; } catch { log = {}; }
  return log;
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { writeJsonAtomic(LOG_FILE, log); } catch {}
  }, COMMAND_LOG.SAVE_DEBOUNCE_MS);
  saveTimer.unref?.();
}

// A typed line as the shell saw it: escape sequences (arrows, mouse) dropped, Backspace
// and Ctrl+U applied, other control bytes removed.
export function cleanTypedLine(raw) {
  let out = "";
  const text = String(raw || "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[O\]][^\x07\x1b]*(\x07|\x1b\\)?|\x1b./g, "");
  for (const ch of text) {
    if (ch === "\x7f" || ch === "\b") out = out.slice(0, -1);
    else if (ch === "\x15") out = "";
    else if (ch >= " " || ch === "\t") out += ch;
  }
  return out.trim();
}

export function recordCommand(sessionId, rawLine) {
  const cmd = cleanTypedLine(rawLine);
  if (!sessionId || !cmd || cmd.length > COMMAND_LOG.MAX_LENGTH) return;
  const all = load();
  const list = (all[sessionId] || []).filter((c) => c !== cmd);
  all[sessionId] = [cmd, ...list].slice(0, COMMAND_LOG.PER_SESSION);
  scheduleSave();
}

export function forgetSessionCommands(sessionId) {
  const all = load();
  if (!all[sessionId]) return;
  delete all[sessionId];
  scheduleSave();
}

// The shell's own history file, newest first. zsh's extended lines carry a
// ": <time>:<duration>;" prefix; PowerShell keeps PSReadLine's file under APPDATA.
function historyFileFor(shellId) {
  const home = os.homedir();
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Microsoft", "Windows", "PowerShell", "PSReadLine", "ConsoleHost_history.txt");
  }
  if (process.env.HISTFILE) return process.env.HISTFILE;
  return path.join(home, String(shellId || process.env.SHELL || "").includes("zsh") ? ".zsh_history" : ".bash_history");
}

export function readShellHistory(shellId) {
  const file = historyFileFor(shellId);
  let text;
  try {
    const stat = fs.statSync(file);
    const start = Math.max(0, stat.size - COMMAND_LOG.SHELL_TAIL_BYTES);
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    text = buf.toString("utf8");
  } catch { return []; }
  const seen = new Set();
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0 && out.length < COMMAND_LOG.SHELL_LIMIT; i--) {
    const cmd = lines[i].replace(/^: \d+:\d+;/, "").trim();
    if (!cmd || cmd.endsWith("\\") || seen.has(cmd)) continue;
    seen.add(cmd);
    out.push(cmd);
  }
  return out;
}

export function sessionCommands(sessionId, shellId) {
  return { session: load()[sessionId] || [], shell: readShellHistory(shellId) };
}
