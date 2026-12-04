// Load an image/file into the OS clipboard so terminal CLIs (Claude Code, Codex)
// can read it on Ctrl+V — mirrors pasting directly on the host machine.
// Also the text clipboard read/write behind lib/clipboardWatcher.js and 2-way sync.
import { spawn } from "child_process";
import { findLinuxDisplayEnv } from "./x11Display.js";
import { CLIPBOARD } from "./constants.js";
import { getWinClipboardSequence, hasWinClipboardApi, readWinClipboardText } from "./clipboardWin.js";

// Kill a clipboard tool that outlives its budget: a hung one would never settle, wedging its caller.
function armTimeout(p, cmd, timeoutMs, reject) {
  return setTimeout(() => {
    p.kill();
    reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
  }, timeoutMs);
}

const toolEnv = () => {
  const extra = findLinuxDisplayEnv();
  return extra ? { ...process.env, ...extra } : process.env;
};

function run(cmd, args, input, timeoutMs = CLIPBOARD.writeTimeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"], windowsHide: true, env: toolEnv() });
    const timer = armTimeout(p, cmd, timeoutMs, reject);
    let err = "";
    if (p.stderr) p.stderr.on("data", (d) => { err += d.toString(); });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    // "exit", not "close": xclip forks a child that keeps owning the selection and holds
    // the inherited stderr open, so "close" never came and every write timed out.
    p.on("exit", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(err.trim() || `${cmd} exited ${code}`));
    });
    // A tool exiting before consuming stdin EPIPEs the write — exit already rejects.
    p.stdin.on("error", () => {});
    if (input != null) p.stdin.write(input);
    p.stdin.end();
  });
}

// Capture stdout of a command as a string (for reading clipboard text)
function runText(cmd, args, timeoutMs = CLIPBOARD.readTimeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: toolEnv() });
    const timer = armTimeout(p, cmd, timeoutMs, reject);
    let out = "";
    let err = "";
    if (p.stdout) {
      p.stdout.on("data", (d) => {
        out += d.toString();
        if (out.length > CLIPBOARD.maxReadBytes) p.kill();
      });
    }
    if (p.stderr) p.stderr.on("data", (d) => { err += d.toString(); });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(out) : reject(new Error(err.trim() || `${cmd} exited ${code}`));
    });
  });
}

const isImage = (type) => typeof type === "string" && type.startsWith("image/");

// Per-OS: put an image (pixel data) vs a file reference onto the system clipboard.
const PLATFORM = {
  darwin: {
    image: (p) => run("osascript", ["-e", `set the clipboard to (read (POSIX file ${JSON.stringify(p)}) as «class PNGf»)`]),
    file: (p) => run("osascript", ["-e", `set the clipboard to POSIX file ${JSON.stringify(p)}`])
  },
  linux: {
    image: (p) => run("xclip", ["-selection", "clipboard", "-t", "image/png", "-i", p]),
    file: (p) => run("xclip", ["-selection", "clipboard", "-t", "text/uri-list", "-i"], `file://${p}\n`)
  },
  win32: {
    image: (p) => run("powershell.exe", ["-NonInteractive", "-NoProfile", "-STA", "-Command",
      `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; [System.Windows.Forms.Clipboard]::SetImage([System.Drawing.Image]::FromFile(${JSON.stringify(p)}))`]),
    file: (p) => run("powershell.exe", ["-NonInteractive", "-NoProfile", "-STA", "-Command",
      `Set-Clipboard -Path ${JSON.stringify(p)}`])
  }
};

export async function setClipboardFromFile(filePath, type) {
  const handlers = PLATFORM[process.platform];
  if (!handlers) throw new Error(`clipboard unsupported on ${process.platform}`);
  return isImage(type) ? handlers.image(filePath) : handlers.file(filePath);
}

// Linux readers in preference order: Wayland first, then X11 (xclip, xsel).
function linuxReaders() {
  const readers = [];
  if (process.env.WAYLAND_DISPLAY) readers.push(["wl-paste", ["--no-newline"]]);
  if (process.env.DISPLAY || findLinuxDisplayEnv()) readers.push(["xclip", ["-selection", "clipboard", "-o"]], ["xsel", ["--clipboard", "--output"]]);
  return readers;
}

async function readLinuxClipboard() {
  const readers = linuxReaders();
  if (!readers.length) throw new Error("no display server for clipboard access");
  for (const [cmd, args] of readers) {
    try {
      return await runText(cmd, args);
    } catch (e) {
      // Tool not installed: try the next one; any other failure is real.
      if (e.code !== "ENOENT") throw e;
    }
  }
  throw new Error("no clipboard tool found (install wl-clipboard, xclip or xsel)");
}

// PowerShell's output adds one line break after the clipboard text.
async function readWinClipboardViaPowerShell() {
  const out = await runText("powershell.exe", ["-NonInteractive", "-NoProfile", "-STA", "-Command", "Get-Clipboard -Raw"]);
  return out.endsWith("\r\n") ? out.slice(0, -2) : out;
}

// Per-OS text clipboard read/write for 2-way clipboard sync.
const TEXT_PLATFORM = {
  darwin: {
    get: () => runText("pbpaste", []),
    set: (text) => run("pbcopy", [], text)
  },
  linux: {
    get: readLinuxClipboard,
    set: (text) => run("xclip", ["-selection", "clipboard"], text)
  },
  win32: {
    get: async () => ((await hasWinClipboardApi()) ? readWinClipboardText() : readWinClipboardViaPowerShell()),
    set: (text) => run("powershell.exe", ["-NonInteractive", "-NoProfile", "-STA", "-Command", `$Input | Set-Clipboard`], text)
  }
};

export async function getClipboardText() {
  const ops = TEXT_PLATFORM[process.platform];
  if (!ops) throw new Error(`clipboard unsupported on ${process.platform}`);
  return (await ops.get()).replace(/\r\n/g, "\n");
}

export async function setClipboardText(text) {
  const ops = TEXT_PLATFORM[process.platform];
  if (!ops) throw new Error(`clipboard unsupported on ${process.platform}`);
  return ops.set(text);
}

/**
 * Read the text clipboard only if it may have changed since `lastSeq`.
 * Windows exposes a change counter (GetClipboardSequenceNumber), so an idle
 * clipboard costs one cheap call; elsewhere seq is null and every call reads.
 * @returns {Promise<{seq: number|null, unchanged?: true, text?: string}>}
 */
export async function readClipboardIfChanged(lastSeq) {
  const seq = process.platform === "win32" ? (await getWinClipboardSequence()) || null : null;
  if (seq !== null && seq === lastSeq) return { seq, unchanged: true };
  return { seq, text: await getClipboardText() };
}
