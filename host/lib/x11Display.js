// The user's X display for a process started without one (a restart from ssh or a tty,
// a service). Found the way a person would: a socket in /tmp/.X11-unix that accepts
// this user's Xauthority. Remembered once found. Null when DISPLAY/WAYLAND_DISPLAY is
// already set, off Linux, or when no display answers (a headless server).
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// Self-contained on purpose: the PTY daemon bundles this file, and lib/constants.js pulls
// in native modules the daemon bundle can't carry.
const X11_SOCKET_DIR = "/tmp/.X11-unix"; // X<n> there is display :n
const PROBE_TIMEOUT_MS = 1500;

let found;

export function findLinuxDisplayEnv() {
  if (process.platform !== "linux" || process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return null;
  if (found !== undefined) return found;
  found = null;
  const xauth = [process.env.XAUTHORITY, path.join(os.homedir(), ".Xauthority"), `/run/user/${process.getuid?.()}/gdm/Xauthority`]
    .filter((f) => f && fs.existsSync(f));
  let sockets = [];
  try { sockets = fs.readdirSync(X11_SOCKET_DIR).filter((n) => /^X\d+$/.test(n)); } catch {}
  for (const sock of sockets) {
    for (const auth of xauth) {
      const env = { ...process.env, DISPLAY: `:${sock.slice(1)}`, XAUTHORITY: auth };
      const probe = spawnSync("xclip", ["-selection", "clipboard", "-o"], { env, timeout: PROBE_TIMEOUT_MS, stdio: ["ignore", "ignore", "pipe"] });
      // An empty clipboard still exits non-zero, but says so instead of refusing the display.
      const refused = /can't open display|authorization|no protocol/i.test(String(probe.stderr || ""));
      if (!probe.error && !refused) {
        found = { DISPLAY: env.DISPLAY, XAUTHORITY: auth };
        return found;
      }
    }
  }
  return null;
}

/** A display this process can draw on: its own, or one found above. */
export const hasDesktopDisplay = () => process.platform === "linux" && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || findLinuxDisplayEnv());
