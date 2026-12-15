// Common shell commands for inline suggestions (destructive commands omitted).
export const COMMON_COMMANDS = [
  // git
  "git status", "git add .", "git commit -m \"\"", "git push", "git pull", "git fetch",
  "git diff", "git log --oneline", "git branch", "git checkout", "git checkout -b",
  "git switch", "git stash", "git stash pop", "git merge", "git rebase", "git clone",
  "git remote -v", "git restore",
  // npm / yarn / pnpm / bun
  "npm install", "npm ci", "npm run dev", "npm run build", "npm run test",
  "npm run lint", "npm outdated", "pnpm install", "pnpm dev", "yarn dev", "bun install",
  // navigation / filesystem
  "cd ..", "cd ~", "cd -", "ls -la", "ll", "mkdir -p", "cp -r", "find . -name", "du -sh", "chmod +x", "ln -s",
  // search / text
  "grep -rn", "grep -i", "wc -l", "tail -f",
  // process / system
  "ps aux", "df -h", "free -h", "lsof -i", "netstat -tlnp",
  // docker
  "docker ps", "docker ps -a", "docker images", "docker logs -f", "docker exec -it",
  "docker compose up -d", "docker compose down", "docker build -t",
  // misc
  "code .",
  // AI CLI
  "claude", "claude --continue", "claude --resume", "claude --dangerously-skip-permissions", "claude mcp", "codex", "codex --full-auto"
];

export const DESKTOP_BREAKPOINT = 760;
export const MOBILE_FONT_BREAKPOINT = 768;
export const PANE_WIDTH = { min: 400, max: Infinity };
export const PANE_GAP_PX = 2;
export const PANE_ROW_PADDING_PX = 0;
export const MAX_LIVE_PANES = 12;

// Touch long-press → drag-to-reorder on a session row: hold this long without
// moving to arm, and cancel the hold past this much movement (it's a scroll).
export const DRAG_HOLD_MS = 250;
// Character kept before the caret in the terminal's input field on Android. SwiftKey
// ignores autocapitalize="off" and shifts whenever the text before the caret is empty;
// it skips zero-width and no-break spaces too (tested on a phone), but not a control
// character. Ctrl+A can't come from a soft keyboard, and Gboard/Samsung are unaffected.
export const CAPS_SENTINEL = "\u0001";
// Two of them: a Backspace on an empty line deletes one (and is passed on as a real
// Backspace), the other keeps SwiftKey unshifted until the refill — with one, a held
// Backspace emptied the field on every repeat and the keyboard flickered.
export const CAPS_SENTINEL_FILL = CAPS_SENTINEL.repeat(2);
// How many recently shown sessions the quick switcher keeps.
export const RECENT_SESSIONS_MAX = 12;
// Corner badge on a session icon while it runs inside a terminal multiplexer.
export const MUX_BADGES = {
  byobu: { letter: "B", color: "#e95420" },
  tmux: { letter: "T", color: "#1bb91f" },
  psmux: { letter: "P", color: "#2d7dd2" },
  screen: { letter: "S", color: "#8b919c" }
};
// After a hold opens a menu on release, the click that follows it is not a tap on the row.
export const CLICK_SWALLOW_MS = 400;
export const DRAG_MOVE_TOLERANCE_PX = 8;
// Dragging near the list's top/bottom edge scrolls it; the step grows the closer the finger gets.
export const DRAG_AUTOSCROLL = { edgePx: 64, maxStepPx: 16 };
// Swiping a session row (mobile list): left asks to close it, right marks a finished one as
// seen. The row follows the finger once the move is clearly sideways; a release past closePx acts.
export const SESSION_SWIPE = { startPx: 14, closePx: 90, maxPx: 140, ratio: 1.5, settleMs: 200 };

export const SIDEBAR_WIDTH = { default: 190, min: 180, max: Infinity };
export const RIGHT_PANEL_WIDTH = { default: 190, min: 190, max: Infinity };
export const RECENT_DOCK_WIDTH = 220;
export const EDITOR_PANEL_WIDTH = { default: 420, min: 280, max: Infinity };

// Buttons user can toggle in settings; Update and Settings are excluded.
// group = where the flag is stored (shared header array vs own pane boolean);
// section = which settings page lists it.
export const TOGGLEABLE_BUTTONS = [
  { id: "remote", labelKey: "menu.remoteDesktop", descKey: "menu.remoteDesktopHint", group: "header", section: "remote" },
  { id: "sites", labelKey: "menu.sites", descKey: "menu.sitesHint", group: "header", section: "remote" },
  { id: "mobile", labelKey: "mobile.androidDevice", descKey: "mobile.androidDeviceHint", group: "header", section: "remote" },
  { id: "notifications", labelKey: "menu.bellButton", descKey: "menu.bellButtonHint", group: "header", section: "plugins" },
  { id: "folder", labelKey: "menu.showFolder", group: "pane", section: "terminal", storeKey: "showFolderButton", setterKey: "setShowFolderButton" },
  { id: "note", labelKey: "menu.showNote", group: "pane", section: "terminal", storeKey: "showNoteButton", setterKey: "setShowNoteButton" }
];

export const MOBILE_PANEL_WIDTH = { default: 300, min: 240, max: Infinity };

export const MOBILE_FLOAT = {
  width: { default: 300, min: 240, max: 900 },
  height: { default: 620, min: 320 },
  margin: 12,
  defaultOffset: 24
};

export const ARTIFACT_STACK_MAX = 20;
export const WORKSPACE_GIT_POLL_MS = 10000;
// Nested-repo scan depth; shallow by default to avoid drowning active repo.
// retry*: the panel mounts before the bus is up on a cold load, so a first scan that
// answered "Not connected" is retried with backoff instead of sticking on empty.
export const REPO_SCAN = { maxDepth: 1, deepMaxDepth: 3, cacheTtlMs: 30000, retryBaseMs: 1000, retryMaxMs: 16000 };
// Which repo the Git tab opens by default, in order of preference.
export const DEFAULT_REPO_BRANCHES = ["main", "master"];

export const HISTORY_FETCH = {
  topThresholdLines: 5,
  guardMs: 600,
  minFetchBytes: 256,
  chainMax: 3,
  chainDebounceMs: 300,
  disabled: false
};

export const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
// All staged files together — one prompt carries them in a single message to the host and model.
export const MAX_ATTACHMENTS_TOTAL_SIZE = 25 * 1024 * 1024;
// Wait for the host to take an attachment: a base, plus time for the bytes themselves —
// a 600 KB screenshot over a tunnel, then the host's clipboard write, took longer than a
// flat 3 s and was put back in the tray although it had arrived.
export const CLIPBOARD_ATTACH_TIMEOUT = 6000;
export const CLIPBOARD_ATTACH_MS_PER_KB = 15;
export const CLIPBOARD_ATTACH_GAP = 150;
export const INPUT_ENTER_DELAY = 100;
export const INPUT_MAX_HEIGHT_MOBILE = 101;
export const INPUT_MAX_HEIGHT_DESKTOP = 200;

// ANSI control keys sent from text input (Ctrl only so Cmd+C stays copy on macOS).
export const INPUT_CONTROL_KEYS = {
  Escape: { data: "\x1b" },
  c: { ctrl: true, data: "\x03", requireNoSelection: true },
  d: { ctrl: true, data: "\x04" },
  z: { ctrl: true, data: "\x1a" },
  l: { ctrl: true, data: "\x0c" }
};

// Debounce terminalStore localStorage writes to prevent main-thread blocking.
export const PERSIST_DEBOUNCE_MS = 250;

export const WATCH_DEBOUNCE_MS = 400;
export const MAX_CHANGED_BADGE = 999;

export const NOTE_SUGGESTIONS = ["check again", "continue", "summarize"];

// Syncs NotePanel state between pinned strip and modal mounts.
export const NOTE_SYNC_EVENT = "terminal:noteSync";

export const OPEN_SESSION_EVENT = "terminal:openSession";

export const STRIP_ROTATE_MS = 5000;
export const STRIP_FADE_MS = 250;
export const STRIP_QUOTA_PIN_PCT = 90;

export const TERMINAL_OPTIONS = {
  cursorBlink: true,
  fontSize: 12,
  fontSizeMobile: 12,
  fontFamily: 'ui-monospace, "SF Mono", "Cascadia Code", "Roboto Mono", "Noto Sans Mono", Menlo, Monaco, "Courier New", monospace',
  scrollback: 15000,
  convertEol: true,
  allowProposedApi: true,
  scrollOnUserInput: true,
  fastScrollModifier: "none",
  smoothScrollDuration: 0,
  rescaleOverlappingGlyphs: true,
  minimumContrastRatio: 4.5,
  macOptionIsMeta: true
};

export function effectiveFontSize(fontSizeSetting) {
  if (fontSizeSetting != null) return fontSizeSetting;
  const mobile = typeof window !== "undefined" && window.innerWidth < MOBILE_FONT_BREAKPOINT;
  return mobile ? TERMINAL_OPTIONS.fontSizeMobile : TERMINAL_OPTIONS.fontSize;
}

export const TERMINAL_BG_ALPHA = 0.8;
export const TERMINAL_BG_PREVIEW_ALPHA = 0.25;
export const TERMINAL_BG_VEIL_RGB = "16,16,20";
export const TERMINAL_BG_LIFT_RGB = "116,120,136";
export const TERMINAL_BG_LIFT = 0.28;
export const TERMINAL_BG_DARK = "#101014";
export const TERMINAL_BG_OPACITY = { min: 0.3, max: 0.95, step: 0.01 };
export const TERMINAL_BACKGROUNDS = {
  none: { label: "None" },
  art1: { label: "Anime 1", src: "/backgrounds/bg9.jpg" },
  art2: { label: "Anime 2", src: "/backgrounds/bg2.jpg" },
  art3: { label: "Anime 3", src: "/backgrounds/bg3.jpg" },
  art4: { label: "Anime 4", src: "/backgrounds/bg4.jpg" },
  art5: { label: "Anime 5", src: "/backgrounds/bg5.jpg" },
  art7: { label: "Anime 7", src: "/backgrounds/bg7.jpg" },
  art8: { label: "Anime 8", src: "/backgrounds/bg8.jpg" },
  art9: { label: "Anime 9", src: "/backgrounds/bg10.jpg" },
  art10: { label: "Anime 10", src: "/backgrounds/bg11.jpg" },
  art11: { label: "Anime 11", src: "/backgrounds/bg12.jpg" },
  art12: { label: "Anime 12", src: "/backgrounds/bg13.jpg" }
};

// Sets canvas background transparent so pane veil layers show through.
export function applyTerminalBackground(xtermTheme, bgKey) {
  if (!xtermTheme || !bgKey || bgKey === "none") return xtermTheme;
  if (!TERMINAL_BACKGROUNDS[bgKey] && !String(bgKey).startsWith("custom")) return xtermTheme;
  return { ...xtermTheme, background: `${TERMINAL_BG_DARK}00` };
}

export function customBgId(bgKey) {
  if (bgKey === "custom") return "custom";
  return typeof bgKey === "string" && bgKey.startsWith("custom:") ? bgKey.slice(7) : null;
}

export function backgroundSrc(bgKey, customItems = []) {
  const id = customBgId(bgKey);
  if (id) return customItems.find((it) => it?.id === id)?.dataUrl || null;
  return TERMINAL_BACKGROUNDS[bgKey]?.src || null;
}

export function backgroundLabel(bgKey) {
  return TERMINAL_BACKGROUNDS[bgKey]?.label || (customBgId(bgKey) ? "Custom" : TERMINAL_BACKGROUNDS.none.label);
}

export const BG_LIST_TIMEOUT_MS = 4000;
export const BG_SAVE_TIMEOUT_MS = 20000;

export function paneBackgroundKey(keys, index) {
  if (!Array.isArray(keys) || keys.length === 0) return "none";
  return keys[index % keys.length] || "none";
}

export function resolvableBackgroundKeys(keys, customItems = []) {
  if (!Array.isArray(keys)) return [];
  return keys.filter((k) => {
    const id = customBgId(k);
    if (id) return customItems.some((it) => it?.id === id);
    return k === "none" || !!TERMINAL_BACKGROUNDS[k];
  });
}

export function resolvePaneBackground(sessionKey, poolKeys, customItems = [], index = 0) {
  const override = resolvableBackgroundKeys([sessionKey], customItems)[0];
  return override || paneBackgroundKey(resolvableBackgroundKeys(poolKeys, customItems), index);
}

export const RENDERER = {
  gpuAcceleration: "auto",
  smoothScrollDuration: 125
};

export const ADDONS = {
  clipboard: true,
  search: true,
  image: true
};

// Floor for emitting resize to avoid locking PTY to an unsettled transition width.
export const MIN_COLS = 30;
export const MIN_ROWS = 2;

export const SETTLE_DEBOUNCE_MS = 100;
// Wait for mobile orientation change layout to settle before refitting PTY.
export const ORIENTATION_SETTLE_MS = 600;
// Debounce resume triggers into a single peekSeq recovery round-trip.
export const RECOVER_DEBOUNCE_MS = 150;
export const PEEK_TIMEOUT_MS = 4000;
export const GAP_FETCH_TIMEOUT_MS = 3000;
// Quiet-tail probe: after a burst's output goes silent this long, one peekSeq checks
// for a lost tail (no later chunk exists to trip the seq law).
export const QUIET_PROBE_AFTER_MS = 5000;
export const QUIET_PROBE_POLL_MS = 2000;
export const JOIN_ACK_TIMEOUT_MS = 8000;
export const AGENT_CLIS_TTL_MS = 60000;
// A request sent while the bus is still connecting gets no reply; ask again this often, this many times.
export const AGENT_CLIS_RETRY_MS = 1500;
export const AGENT_CLIS_MAX_RETRIES = 5;
export const AGENT_HISTORY_TTL_MS = 30000;
export const AGENT_HISTORY_ROWS = 40;
export const AGENT_HISTORY_MAX_HEIGHT = "28%";
export const STARTUP_CMD_DELAY_MS = 400;

// Touch-scroll to TUI SGR mouse wheel mapping for alternate buffer apps.
export const TOUCH_SCROLL = {
  lineHeight: 18,
  sensitivity: 1.0,
  friction: 0.95,
  minVelocity: 0.3,
  maxVelocity: 55,
  wheelStepLines: 1,
  tuiThrottleMs: 50,
  momentumRenderCadenceMs: 33,
  tuiBackpressureTimeoutMs: 120,
  sgrUp: (x, y) => `\x1b[<64;${x};${y}M`,
  sgrDown: (x, y) => `\x1b[<65;${x};${y}M`
};

export const TOUCH_SELECT = {
  longPressMs: 450,
  moveTolerance: 10,
  wordChars: /[A-Za-z0-9._\-/~:@]/
};

export const PATH_SUGGEST = {
  verbs: ["cd", "ls", "ll", "cat", "less", "more", "head", "tail", "vim", "nvim", "nano", "bat", "code", "code-insiders", "rm", "cp", "mv", "mkdir", "touch", "chmod", "open", "grep"],
  // Short: a file created a minute ago must still show up in the next completion.
  ttlMs: 10 * 1000,
  debounceMs: 120,
  maxDirs: 20,
  maxResults: 8
};

export const SWIPE_TAB = {
  minDistance: 60,
  ratio: 1.5,
  maxDuration: 500
};

// Treat ESC sequences as non-typing so badges survive scrolling in alt-screen apps.
export const isUserTyping = (d) => !!d && d.charCodeAt(0) !== 0x1b;

// Escape response sequences emitted by xterm (must not leak to PTY).
// Replayed history is drawn a frame or more after the join ends, and xterm answers the
// queries in it (DA/CPR) then. Reports in this window after a join are dropped too, or
// they land on the shell's line as "1;2c".
export const REPLAY_REPORT_QUIET_MS = 1500;

export const isTerminalReport = (d) => typeof d === "string" && (
  /^\x1b\[[?>=][0-9;]*c$/.test(d) ||
  /^\x1b\[[0-9]+;[0-9]+R$/.test(d) ||
  /^\x1b\[0n$/.test(d) ||
  /^\x1b\]\d+;/.test(d)
);

export const MAC_KEY = { label: "⌘", key: "Meta", modifier: true };

// Key pool for customizable terminal keyboard.
// Phone key grid under the command box (Termux-style, 2×7). Arrows form an inverted T.
// `hold` is what a long press sends instead (marked with a corner dot); `repeat` keys
// fire again and again while held. Ids not in TERMINAL_KEY_POOL define themselves.
export const TERMINAL_GRID_ROWS = [
  [
    { id: "esc", label: "ESC" },
    { id: "ctrlC", hold: { key: "d", ctrl: true, label: "^D" } },
    // Delete the word before the cursor (Ctrl+W, as in bash/zsh/readline); repeats while held.
    { id: "delWord", label: "⌫WORD", key: "w", type: "ctrl", repeat: true },
    { id: "slash", label: "/", key: "/", type: "key", hold: { key: "\\", label: "\\" } },
    // Arrows are drawn as icons: the font's ← glyph renders smaller than ↑ ↓ →.
    { id: "up", repeat: true, icon: "ArrowUp" },
    { id: "del", label: "DEL", repeat: true },
    { id: "pgup", label: "PGUP", repeat: true }
  ],
  [
    { id: "tab", label: "TAB", hold: { key: "Tab", shift: true, label: "⇧TAB" } },
    { id: "ctrl", label: "CTRL" },
    { id: "opt", label: "ALT" },
    { id: "left", repeat: true, icon: "ArrowLeft" },
    { id: "down", repeat: true, icon: "ArrowDown" },
    { id: "right", repeat: true, icon: "ArrowRight" },
    { id: "pgdn", label: "PGDN", repeat: true }
  ]
];
export const GRID_HOLD_MS = 450;
// The page strip starts following the finger (and the press stops being a key tap)
// after this much sideways travel, flips
// page when let go past this share of its width, drags at this fraction past either
// end, and settles over this long.
export const GRID_DRAG_START_PX = 8;
export const GRID_SNAP_RATIO = 0.25;
export const GRID_EDGE_RESIST = 0.3;
export const GRID_SETTLE_MS = 220;
// Page 2: the history key, then this many slots for custom command keys.
export const QUICK_KEY_SLOTS = 13;
// An older host never answers the history request; stop waiting after this.
export const SESSION_COMMANDS_TIMEOUT_MS = 5000;
export const QUICK_KEY_SCOPES = ["all", "os", "host", "workspace", "device"];
export const QUICK_KEY_LABEL_MAX = 24;
export const QUICK_KEY_COMMAND_MAX = 4000;
export const QUICK_KEYS_DEVICE_STORE = "9remote.quickKeys";
export const PLATFORM_NAMES = { linux: "Linux", win32: "Windows", darwin: "macOS" };
export const GRID_REPEAT_DELAY_MS = 400;
export const GRID_REPEAT_MS = 60;

export const TERMINAL_KEY_POOL = [
  // Modifiers
  { id: "ctrl", label: "Ctrl", key: "Ctrl", type: "modifier" },
  { id: "opt", label: "Opt", key: "Alt", type: "modifier" },
  { id: "shift", label: "Shift", key: "Shift", type: "modifier" },
  { id: "meta", label: "⌘", key: "Meta", type: "modifier" },
  // Core
  { id: "esc", label: "Esc", key: "Escape", type: "key" },
  { id: "tab", label: "Tab", key: "Tab", type: "key" },
  { id: "enter", label: "↵", key: "Enter", type: "key" },
  { id: "backspace", label: "⌫", key: "Backspace", type: "key" },
  // Arrows
  { id: "up", label: "↑", key: "ArrowUp", type: "arrow" },
  { id: "down", label: "↓", key: "ArrowDown", type: "arrow" },
  { id: "left", label: "←", key: "ArrowLeft", type: "arrow" },
  { id: "right", label: "→", key: "ArrowRight", type: "arrow" },
  // Navigation
  { id: "home", label: "Home", key: "Home", type: "key" },
  { id: "end", label: "End", key: "End", type: "key" },
  { id: "pgup", label: "PgUp", key: "PageUp", type: "key" },
  { id: "pgdn", label: "PgDn", key: "PageDown", type: "key" },
  { id: "del", label: "Del", key: "Delete", type: "key" },
  { id: "ins", label: "Ins", key: "Insert", type: "key" },
  // Ctrl combos
  { id: "ctrlA", label: "^A", key: "a", type: "ctrl" },
  { id: "ctrlC", label: "^C", key: "c", type: "ctrl" },
  { id: "ctrlD", label: "^D", key: "d", type: "ctrl" },
  { id: "ctrlE", label: "^E", key: "e", type: "ctrl" },
  { id: "ctrlK", label: "^K", key: "k", type: "ctrl" },
  { id: "ctrlL", label: "^L", key: "l", type: "ctrl" },
  { id: "ctrlN", label: "^N", key: "n", type: "ctrl" },
  { id: "ctrlP", label: "^P", key: "p", type: "ctrl" },
  { id: "ctrlR", label: "^R", key: "r", type: "ctrl" },
  { id: "ctrlT", label: "^T", key: "t", type: "ctrl" },
  { id: "ctrlU", label: "^U", key: "u", type: "ctrl" },
  { id: "ctrlW", label: "^W", key: "w", type: "ctrl" },
  { id: "ctrlX", label: "^X", key: "x", type: "ctrl" },
  { id: "ctrlY", label: "^Y", key: "y", type: "ctrl" },
  { id: "ctrlZ", label: "^Z", key: "z", type: "ctrl" },
  { id: "ctrlB", label: "^B", key: "b", type: "ctrl" },
  // Delete the word before the cursor (Ctrl+W, as in bash/zsh/readline)
  { id: "delWord", label: "⌫Word", key: "w", type: "ctrl" },
  // Delete the word after the cursor (Alt+D in readline/zsh)
  { id: "delWordFwd", label: "Word⌦", key: "d", type: "combo", mods: { alt: true } },
  // Opens the number pad (0–20) for picking menu entries (byobu, fzf, selects)
  { id: "num", label: "NUM", type: "numpad" },
  { id: "ctrlF", label: "^F", key: "f", type: "ctrl" },
  { id: "ctrlG", label: "^G", key: "g", type: "ctrl" },
  { id: "ctrlO", label: "^O", key: "o", type: "ctrl" },
  { id: "ctrlS", label: "^S", key: "s", type: "ctrl" },
  { id: "ctrlQ", label: "^Q", key: "q", type: "ctrl" },
  { id: "ctrlBackslash", label: "^\\", key: "\\", type: "ctrl" },
  { id: "ctrlRBracket", label: "^]", key: "]", type: "ctrl" },
  // Fixed combos: `mods` are applied on top of whatever modifier is latched
  { id: "shiftTab", label: "⇧Tab", key: "Tab", type: "combo", mods: { shift: true } },
  { id: "ctrlLeft", label: "^←", key: "ArrowLeft", type: "combo", mods: { ctrl: true } },
  { id: "ctrlRight", label: "^→", key: "ArrowRight", type: "combo", mods: { ctrl: true } },
  { id: "shiftUp", label: "⇧↑", key: "ArrowUp", type: "combo", mods: { shift: true } },
  { id: "shiftDown", label: "⇧↓", key: "ArrowDown", type: "combo", mods: { shift: true } },
  { id: "altB", label: "A-B", key: "b", type: "combo", mods: { alt: true } },
  { id: "altF", label: "A-F", key: "f", type: "combo", mods: { alt: true } },
  { id: "altD", label: "A-D", key: "d", type: "combo", mods: { alt: true } },
  { id: "altDot", label: "A-.", key: ".", type: "combo", mods: { alt: true } },
  { id: "altBksp", label: "A-⌫", key: "Backspace", type: "combo", mods: { alt: true } },
  // Function keys
  { id: "f1", label: "F1", key: "F1", type: "key" },
  { id: "f2", label: "F2", key: "F2", type: "key" },
  { id: "f3", label: "F3", key: "F3", type: "key" },
  { id: "f4", label: "F4", key: "F4", type: "key" },
  { id: "f5", label: "F5", key: "F5", type: "key" },
  { id: "f6", label: "F6", key: "F6", type: "key" },
  { id: "f7", label: "F7", key: "F7", type: "key" },
  { id: "f8", label: "F8", key: "F8", type: "key" },
  { id: "f9", label: "F9", key: "F9", type: "key" },
  { id: "f10", label: "F10", key: "F10", type: "key" },
  { id: "f11", label: "F11", key: "F11", type: "key" },
  { id: "f12", label: "F12", key: "F12", type: "key" },
  // Symbols
  { id: "pipe", label: "|", key: "|", type: "key" },
  { id: "tilde", label: "~", key: "~", type: "key" },
  { id: "slash", label: "/", key: "/", type: "key" },
  { id: "backslash", label: "\\", key: "\\", type: "key" },
  { id: "dash", label: "-", key: "-", type: "key" },
  { id: "underscore", label: "_", key: "_", type: "key" },
  { id: "space", label: "␣", key: " ", type: "key" },
  { id: "amp", label: "&", key: "&", type: "key" },
  { id: "star", label: "*", key: "*", type: "key" },
  { id: "dollar", label: "$", key: "$", type: "key" },
  { id: "backtick", label: "`", key: "`", type: "key" },
  { id: "squote", label: "'", key: "'", type: "key" },
  { id: "dquote", label: "\"", key: "\"", type: "key" },
  { id: "colon", label: ":", key: ":", type: "key" },
  { id: "semicolon", label: ";", key: ";", type: "key" },
  { id: "equals", label: "=", key: "=", type: "key" },
  { id: "plus", label: "+", key: "+", type: "key" },
  { id: "lt", label: "<", key: "<", type: "key" },
  { id: "gt", label: ">", key: ">", type: "key" },
  { id: "lparen", label: "(", key: "(", type: "key" },
  { id: "rparen", label: ")", key: ")", type: "key" },
  { id: "lbracket", label: "[", key: "[", type: "key" },
  { id: "rbracket", label: "]", key: "]", type: "key" },
  { id: "lbrace", label: "{", key: "{", type: "key" },
  { id: "rbrace", label: "}", key: "}", type: "key" },
  { id: "hash", label: "#", key: "#", type: "key" },
  { id: "bang", label: "!", key: "!", type: "key" },
  { id: "at", label: "@", key: "@", type: "key" },
  { id: "percent", label: "%", key: "%", type: "key" },
  { id: "caret", label: "^", key: "^", type: "key" },
  { id: "question", label: "?", key: "?", type: "key" }
];

// The page-2 key picker: built-in keys grouped as shown (labels: mobileKeyboard.qk_grp_<id>).
export const QUICK_KEY_PICKER_GROUPS = [
  { id: "modifiers", ids: ["ctrl", "opt", "shift", "meta"] },
  { id: "core", ids: ["esc", "tab", "shiftTab", "enter", "backspace", "delWord", "delWordFwd", "num", "space", "del", "ins"] },
  { id: "arrows", ids: ["up", "down", "left", "right", "ctrlLeft", "ctrlRight", "shiftUp", "shiftDown"] },
  { id: "nav", ids: ["home", "end", "pgup", "pgdn"] },
  { id: "ctrl", ids: ["ctrlC", "ctrlD", "ctrlZ", "ctrlL", "ctrlR", "ctrlA", "ctrlE", "ctrlU", "ctrlK", "ctrlW", "ctrlB", "ctrlF", "ctrlP", "ctrlN", "ctrlT", "ctrlX", "ctrlY", "ctrlG", "ctrlO", "ctrlS", "ctrlQ", "ctrlBackslash", "ctrlRBracket"] },
  { id: "alt", ids: ["altB", "altF", "altD", "altDot", "altBksp"] },
  { id: "fn", ids: ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12"] },
  { id: "symbols", ids: ["pipe", "tilde", "slash", "backslash", "dash", "underscore", "amp", "star", "dollar", "backtick", "squote", "dquote", "colon", "semicolon", "equals", "plus", "lt", "gt", "lparen", "rparen", "lbracket", "rbracket", "lbrace", "rbrace", "hash", "bang", "at", "percent", "caret", "question"] }
];
// Pool keys drawn as icons on the grid (the font's arrow glyphs render unevenly).
// Number pad: buttons 0…NUMPAD_MAX; the auto-Enter setting's name in the synced prefs.
export const NUMPAD_MAX = 20;
export const NUMPAD_AUTO_ENTER_PREF = "numAutoEnter";
// A string is an icon name; { icon, prefix } draws a short text before it (^ for Ctrl).
export const QUICK_KEY_ICONS = {
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
  ctrlLeft: { icon: "ArrowLeft", prefix: "^" }, ctrlRight: { icon: "ArrowRight", prefix: "^" },
  shiftUp: { icon: "ArrowUp", prefix: "⇧" }, shiftDown: { icon: "ArrowDown", prefix: "⇧" }
};

export const TERMINAL_DEFAULT_BASIC = [
  "esc", "up", "down", "ctrlC", "ctrl", "opt", "shift", "tab", "slash"
];

export const TERMINAL_PINNED_KEY_ID = "enter";

export const TERMINAL_DEFAULT_EXTRA = [
  ["left", "right", "home", "end", "pgup", "pgdn", "del"],
  ["ctrlZ", "ctrlR", "ctrlL", "ctrlA", "ctrlE", "ctrlW", "ctrlD"],
  ["f1", "f2", "f3", "f4", "f5", "f10", "f11"]
];
export const TERMINAL_EXTRA_ROW_COUNT = 3;

export const BUTTON_STYLES = {
  base: "flex items-center justify-center rounded-brand font-semibold transition-all duration-150 ease-out active:scale-[0.94]",
  textNormal: "text-xs",
  textSmall: "text-[11px]",
  normal: "bg-surface-2 hover:bg-surface-3 text-text",
  arrow: "bg-surface-2 hover:bg-surface-3 text-text text-sm",
  modifierActive: "bg-brand-500 text-white shadow-sm",
  pinned: "bg-brand-500/15 hover:bg-brand-500/25 text-brand-400",
  size: { minWidth: "34px", height: "32px", paddingLeft: "6px", paddingRight: "6px" },
  sizeLarge: { minWidth: "38px", height: "32px", paddingLeft: "8px", paddingRight: "8px" },
  sizeSmall: { width: "28px", height: "28px" }
};

export const DEFAULT_BRANCHES = ["main", "master"];
export const isDefaultBranch = (branch) => DEFAULT_BRANCHES.includes(branch);

export const OVERFLOW_TIP = {
  DELAY_MS: 400,
  GAP_PX: 6,
  EDGE_PX: 8,
  MAX_WIDTH_PX: 320,
  EST_HEIGHT_PX: 48,
  SLACK_PX: 0.5
};

// History rows: hold this long (touch) to open the row menu; moving farther cancels it (a scroll).
export const HISTORY_ROW_LONG_PRESS_MS = 500;
export const HISTORY_ROW_MOVE_TOLERANCE_PX = 10;

// Session row's conversation info (last activity, size): re-ask while the host bus is
// still opening, then refresh so the time and size keep up with a live chat.
export const CONVERSATION_INFO_RETRY_MS = 2000;
export const CONVERSATION_INFO_REFRESH_MS = 60000;
