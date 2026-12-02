// What each terminal is running, read from /proc (Linux only): the coding agent in front,
// also inside tmux/byobu, and the multiplexer around it. Other platforms report nothing,
// and their icons keep following the hook-reported tool.
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { agentIdFromProcess } from "./agentCatalog.js";
import { FG_PROBE } from "./constants.js";

export const fgProbeSupported = process.platform === "linux";

const ENV_KEY = "NINE_REMOTE_SESSION_ID=";
const shellPids = new Map(); // sessionId -> pid of the PTY's shell
let lastScanAt = 0;
let tmuxMissing = false;

function readStat(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    // comm may hold spaces and parens; the fields after the last ")" are fixed
    const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
    return { comm: s.slice(s.indexOf("(") + 1, s.lastIndexOf(")")), ppid: +f[1], sid: +f[3], tty: +f[4], tpgid: +f[5] };
  } catch { return null; }
}

function readArgs(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean); } catch { return []; }
}

function sessionOf(pid) {
  try {
    const entry = fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((e) => e.startsWith(ENV_KEY));
    return entry ? entry.slice(ENV_KEY.length) : null;
  } catch { return null; }
}

function ttyOf(pid) {
  try { return fs.readlinkSync(`/proc/${pid}/fd/0`); } catch { return null; }
}

// The daemon stamps the session id into each PTY's env. Its shell leads a session on a
// terminal; tmux panes inherit the id too, but their parent is the tmux/screen server.
// (The parent's own env proves nothing: a daemon started from a 9Remote terminal has one.)
function findShells(ids) {
  for (const [id, pid] of shellPids) if (!ids.includes(id) || sessionOf(pid) !== id) shellPids.delete(id);
  const want = new Set(ids.filter((id) => !shellPids.has(id)));
  if (!want.size || Date.now() - lastScanAt < FG_PROBE.RESCAN_MS) return;
  lastScanAt = Date.now();
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    const id = sessionOf(pid);
    if (!id || !want.has(id)) continue;
    const st = readStat(pid);
    if (!st || st.sid !== pid || !st.tty || /^(tmux|screen)/i.test(readStat(st.ppid)?.comm || "")) continue;
    shellPids.set(id, pid);
    want.delete(id);
  }
}

// A process names its agent by title (comm), binary, or the script node runs.
function agentOf(pid, st) {
  const args = readArgs(pid);
  for (const name of [st.comm, args[0], args[1]]) {
    const id = name ? agentIdFromProcess(path.basename(name)) : null;
    if (id) return id;
  }
  return null;
}

// The foreground group's leader, then its parents up to the shell: an agent running a
// piped tool hands the terminal to that tool's group but stays its ancestor.
function front(shellPid) {
  const shell = readStat(shellPid);
  if (!shell || shell.tpgid <= 0 || shell.tpgid === shellPid) return { busy: false, agent: null };
  let pid = shell.tpgid;
  for (let hop = 0; pid > 1 && pid !== shellPid && hop < FG_PROBE.MAX_HOPS; hop++) {
    const st = readStat(pid);
    if (!st) break;
    const agent = agentOf(pid, st);
    if (agent) return { busy: true, agent };
    pid = st.ppid;
  }
  return { busy: true, agent: null };
}

// A pane's shell with an agent in front, or a pane started on the agent itself.
function paneAgent(panePid) {
  const st = readStat(panePid);
  return front(panePid).agent || (st ? agentOf(panePid, st) : null);
}

// tmux clients by the terminal they draw on; byobu is tmux started with byobu's profile.
function tmuxClients() {
  if (tmuxMissing) return Promise.resolve(new Map());
  return new Promise((resolve) => {
    execFile("tmux", ["list-clients", "-F", "#{client_tty}\t#{client_pid}\t#{pane_pid}"],
      { timeout: FG_PROBE.TMUX_TIMEOUT_MS, env: { ...process.env, TMUX: "" } },
      (err, out) => {
        if (err?.code === "ENOENT") tmuxMissing = true;
        const clients = new Map();
        for (const line of err ? [] : out.split("\n")) {
          const [tty, clientPid, panePid] = line.split("\t");
          if (!tty) continue;
          const mux = readArgs(Number(clientPid)).join(" ").includes("byobu") ? "byobu" : "tmux";
          clients.set(tty, { mux, panePid: Number(panePid) || null });
        }
        resolve(clients);
      });
  });
}

/** sessionId -> { agent, mux } for every id whose shell was found. */
export async function probeForegrounds(ids) {
  findShells(ids);
  const out = new Map();
  const unknown = [];
  for (const id of ids) {
    const pid = shellPids.get(id);
    if (!pid) continue;
    const f = front(pid);
    // Something other than an agent in front may be a multiplexer — ask tmux once for all.
    if (f.busy && !f.agent) unknown.push([id, pid]);
    else out.set(id, { agent: f.agent, mux: null });
  }
  if (unknown.length) {
    const clients = await tmuxClients();
    for (const [id, pid] of unknown) {
      const client = clients.get(ttyOf(pid));
      out.set(id, client
        ? { agent: client.panePid ? paneAgent(client.panePid) : null, mux: client.mux }
        : { agent: null, mux: null });
    }
  }
  return out;
}
