// Daemon protocol/code version — bump when daemon behavior changes.
export const DAEMON_VERSION = "78";

// Swapping a terminal between CLI and chat UI: a CLI still holding the conversation when the
// other side resumes it makes Claude start a COPY under a new id, so the swap waits it out.
export const SESSION_MODE = Object.freeze({
  HOLDER_POLL_MS: 150,
  // Ctrl+C x2 again at this point: the first pair may only have cleared a typed prompt.
  HOLDER_RETRY_MS: 1500,
  HOLDER_TIMEOUT_MS: 5000,
  // Grace for engines that do not register their live processes.
  UI_FALLBACK_MS: 400,
  EXIT_KEYS_SETTLE_MS: 300
});

// Staging directory for pasted/attached files before handing to CLI.
export const UPLOAD_DIR = "/tmp/9remote-uploads";

// PowerShell prompt function emitting OSC 7 for cwd tracking.
export function psOsc7PromptCommand() {
  return `function prompt { $p = $PWD.Path -replace '\\\\','/'; "$([char]27)]7;file://$([System.Net.Dns]::GetHostName())$p$([char]27)\\PS $($PWD.Path)> " }`;
}

export function buildShellArgs(shellConfig) {
  if (shellConfig.id === "powershell" || shellConfig.id === "pwsh") {
    return [...shellConfig.args, "-NoExit", "-Command", psOsc7PromptCommand()];
  }
  return shellConfig.args;
}

export const SHELL_OPTIONS = {
  // First present one is the plain terminal's default: PowerShell 7, then Windows PowerShell.
  win32: [
    { id: "pwsh", label: "PowerShell Core", path: "pwsh.exe", args: ["-NoLogo"] },
    { id: "powershell", label: "PowerShell", path: "powershell.exe", args: ["-NoLogo"] },
    { id: "cmd", label: "Command Prompt", path: "cmd.exe", args: [] }
  ],
  unix: [
    { id: "bash", label: "Bash", path: "/bin/bash", args: ["-l"] },
    { id: "zsh", label: "Zsh", path: "/bin/zsh", args: ["-l"] },
    { id: "sh", label: "Sh", path: "/bin/sh", args: ["-l"] }
  ]
};

import fs from "fs";
import path from "path";

// powershell.exe lives in System32\WindowsPowerShell\v1.0 and pwsh.exe under Program Files,
// so a binary counts as present when any PATH directory holds it.
function onPath(exe) {
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  const dirs = [...(process.env.PATH || process.env.Path || "").split(";"), `${sysRoot}\\System32`];
  return dirs.some((dir) => dir && fs.existsSync(path.join(dir, exe)));
}

// Filter Windows shells by binary existence.
export function getShellList() {
  if (process.platform !== "win32") return [];
  return SHELL_OPTIONS.win32.filter((s) => onPath(s.path));
}

// A plain terminal opened without a picked shell: PowerShell on Windows. Agent terminals keep
// the host's own default (COMSPEC), which their launch lines are written for.
export function defaultPlainShellId() {
  if (process.platform !== "win32") return null;
  return getShellList().find((s) => s.id !== "cmd")?.id || null;
}

export function resolveShell(shellId) {
  if (process.platform === "win32") {
    const found = shellId ? SHELL_OPTIONS.win32.find(s => s.id === shellId) : null;
    if (found) return found;
    const env = process.env.COMSPEC;
    if (env) return { id: "cmd", label: "Command Prompt", path: env, args: [] };
    return SHELL_OPTIONS.win32[0];
  }
  const envShell = process.env.SHELL || "/bin/bash";
  const label = envShell.split("/").pop();
  return { id: label, label, path: envShell, args: ["-l"] };
}

// Foreground probe (fgProbe.js): how often terminals are read, how often an unknown
// terminal's shell is looked for again, and the bounds on each read.
export const FG_PROBE = {
  POLL_MS: 2000,
  RESCAN_MS: 10000,
  MAX_HOPS: 12,
  TMUX_TIMEOUT_MS: 1500
};

// Launch words that start a terminal multiplexer, by the badge they get (Windows only;
// Linux reads the real foreground instead).
export const MUX_LAUNCHERS = { psmux: "psmux", pmux: "psmux", tmux: "psmux" };

// Command history key (commandLog.js): lines kept per terminal, longest line kept,
// how much of the shell's history file is read and how many entries it yields.
export const COMMAND_LOG = {
  PER_SESSION: 100,
  MAX_LENGTH: 1000,
  SHELL_TAIL_BYTES: 256 * 1024,
  SHELL_LIMIT: 200,
  SAVE_DEBOUNCE_MS: 2000
};

// /rename → tab name (titleSync.js): how often open conversations are checked, and how
// much of a transcript's end is read for its newest custom title.
export const TITLE_SYNC = {
  POLL_MS: 4000,
  TAIL_BYTES: 512 * 1024
};

// Custom command keys (quickKeys.js).
export const QUICK_KEYS = {
  MAX_KEYS: 300,
  LABEL_MAX: 24,
  COMMAND_MAX: 4000,
  KEY_ID_MAX: 32
};

// PTY bounds: narrow cols irreversibly reflows scrollback.
export const RESIZE_MIN_COLS = 20;
export const RESIZE_MIN_ROWS = 4;
export const RESIZE_MAX_COLS = 2000;
export const RESIZE_MAX_ROWS = 500;
// Delay shrinking to allow soft-keyboard/panel transitions to settle.
export const RESIZE_SHRINK_SETTLE_MS = 300;

export const SESSION_NAME_MAX = 40;
export const AUTO_NAME_RE = /^(Term|Terminal) \d+$/;
export const AUTO_NAME_DEBOUNCE_MS = 800;
// How long a respawned shell waits before the agent resume line is typed into it:
// zsh's instant-prompt discards input that arrives before the first prompt.
export const RESPAWN_RESUME_DELAY_MS = 2000;

// Max bytes per slice to keep base64 envelope under 64KB SCTP limit.
export const OUTPUT_SLICE_BYTES = 45 * 1024;

export const HISTORY = {
  CHUNK_BYTES: 32 * 1024,
  HEAD_BYTES: 512 * 1024,
  HEAD_LINES: 60,
  TITLE_MAX: 120,
  SCAN_FILE_CAP: 200,
  SCAN_DEPTH: 4,
  PER_AGENT_LIMIT: 50,
  DEFAULT_LIMIT: 100,
  CACHE_TTL_MS: 30 * 1000,
  // Claude Code cuts a project dir name at this length and appends a runtime-dependent hash.
  CLAUDE_DIR_NAME_MAX: 200,
  // How much of a Claude transcript's end is read for its newest custom/ai title.
  TITLE_TAIL_BYTES: 512 * 1024,
  // Global search budget: sync scan stops at whichever cap hits first.
  SEARCH_MIN_CHARS: 2,
  SEARCH_QUERY_MAX: 200,
  SEARCH_LIMIT: 50,
  SEARCH_SNIPPET_MAX: 200,
  SEARCH_SNIPPET_PAD: 120,
  SEARCH_TOTAL_BYTES: 64 * 1024 * 1024,
  SEARCH_FILE_BYTES: 32 * 1024 * 1024,
  SEARCH_TIME_BUDGET_MS: 700
};

// Written next to the running daemon; shells find it through BYOBU_LAUNCHER_ENV.
export const BYOBU_LAUNCHER_FILE = "byobuLaunch.sh";
export const BYOBU_LAUNCHER_ENV = "NINE_REMOTE_BYOBU";
// `byobuLaunch.sh [command...]` opens Byobu's own menu. A session created from it (or the first
// one, when none exist) runs the command in the user's shell; attaching to one types nothing.
// Byobu's menu starts a new session with $SHELL, so a one-shot script holding the command
// stands in for it there and deletes itself once run.
export const BYOBU_LAUNCHER_SCRIPT = [
  "#!/bin/sh",
  "# The session's temp ZDOTDIR dies with it; a tmux server must not keep pointing there.",
  "unset ZDOTDIR",
  "[ $# -eq 0 ] && exec byobu",
  "real=\"${SHELL:-/bin/sh}\"",
  "sq() { printf \"'%s'\" \"$(printf '%s' \"$1\" | sed \"s/'/'\\\\\\\\''/g\")\"; }",
  "start=$(mktemp \"${TMPDIR:-/tmp}/9remote-byobu.XXXXXX\") || exit 1",
  "{",
  "  echo '#!/bin/sh'",
  "  echo 'rm -f \"$0\"'",
  "  echo \"export SHELL=$(sq \"$real\")\"",
  "  echo \"exec $(sq \"$real\") -ic $(sq \"$*; exec $(sq \"$real\") -i\")\"",
  "} > \"$start\"",
  "chmod 700 \"$start\"",
  "trap 'rm -f \"$start\"' EXIT",
  "trap 'exit 129' HUP INT TERM",
  "# No server yet: nothing to choose from, so start the session on the command directly.",
  "# A new server must keep the real shell, which tmux also uses for Byobu's status bar.",
  "if ! tmux has-session 2>/dev/null; then",
  "  byobu new-session \"$start\"",
  "else",
  "  SHELL=\"$start\" byobu",
  "fi"
].join("\n") + "\n";

// Recent sessions list shared by every browser of this host (newest first).
export const RECENT_SESSIONS_MAX = 12;
export const RECENT_SESSION_ID_MAX_LEN = 1024;
