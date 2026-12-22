import fs from "fs";
import path from "path";
import https from "https";
import os from "os";
import net from "net";
import { execSync, spawn } from "child_process";
import { writePid, readPid, clearPid, isAlive } from "./pids.js";
import { createLogger } from "../../lib/logger.js";
import { computeDelay } from "./backoff.js";

const logger = createLogger("tunnel");
import { RETRY_CONFIG, SERVER_PORT } from "../../lib/constants.js";
import { probeTunnelOnce } from "./dnsProbe.js";
import { setLastStatus } from "./tunnelHealth.js";
import { createLineReader, parseQuickTunnelUrl, parseMetricsPort, quickTunnelUrlFromHost, isRateLimitOutput } from "./cloudflaredLog.js";
import { noteRateLimited, noteTunnelCreated, rateLimitedUntil, rateLimitError } from "./tunnelGate.js";
import { TUNNEL_DNS } from "../config.js";

// Tunnel-only network probe params (not retry-related)
const TUNNEL_CONFIG = {
  networkCheckIntervalMs: 5000,
  networkRestoreDelayMs: 2500,
  internetCheckTimeoutMs: 3000,
  internetCheckHost: "1.1.1.1",
  internetCheckPort: 443,
  // Sustained edge probe failures required before killing tunnel (URL rotation is costly).
  edgeProbeIntervalMs: 15000,
  edgeProbeFailureThreshold: 3,
  readyTimeoutMs: 1500,
  spawnTimeoutMs: 90000,
  hostPollMs: 3000,
};

// cloudflared /ready endpoint reports active edge connection count on ports 20241-20245.
const CLOUDFLARED_METRICS_PORTS = [20241, 20242, 20243, 20244, 20245];
let metricsPort = null;

async function fetchReady(port, timeoutMs) {
  try {
    const res = await fetch(`http://localhost:${port}/ready`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json();
    return typeof body?.readyConnections === "number" ? body : null;
  } catch {
    return null;
  }
}

// Only count connections if the metrics server matches our active tunnel URL.
async function readyConnectionsOn(port, timeoutMs) {
  const body = await fetchReady(port, timeoutMs);
  if (!body) return null;
  const host = await fetchQuickTunnelHost(port, timeoutMs);
  // Accept missing hostname (named tunnel), reject explicit mismatch.
  if (host && activeTunnelUrl && !activeTunnelUrl.includes(host)) return null;
  return body.readyConnections;
}

async function readyConnections(timeoutMs) {
  if (metricsPort !== null) {
    const conns = await readyConnectionsOn(metricsPort, timeoutMs);
    if (conns !== null) return conns;
    metricsPort = null;
  }
  // Probe ports in parallel so the sweep only takes one timeout.
  const results = await Promise.all(
    CLOUDFLARED_METRICS_PORTS.map(async (port) => ({
      port,
      conns: await readyConnectionsOn(port, timeoutMs),
    }))
  );
  const hit = results.find((r) => r.conns !== null);
  if (!hit) return null;
  metricsPort = hit.port;
  return hit.conns;
}

async function fetchQuickTunnelHost(port, timeoutMs) {
  try {
    const res = await fetch(`http://localhost:${port}/quicktunnel`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json();
    return body?.hostname || null;
  } catch {
    return null;
  }
}

// Detect sleep/wake via gap between setInterval ticks exceeding threshold.
const SLEEP_DETECT_MS = 30000;
let lastTickAt = 0;

let networkMonitorInterval = null;
let lastNetworkState = null;
let currentRestartArg = null;
let restartCallback = null;
let restartInFlight = false;
let restartFailCount = 0;
let isWaitingForInternet = false;
let activeTunnelUrl = null;
let tunnelReadyAt = 0;
let lastScheduleAt = 0;
let killInFlight = false;
let edgeProbeAt = 0;
let edgeFailStreak = 0;
// Whether the current address ever answered, and how many before it were given up unanswered.
let everReachable = false;
let unreachableGiveUps = 0;
const NETWORK_CHANGE_COOLDOWN_MS = 30000;
const SCHEDULE_DEBOUNCE_MS = 5000;

const BIN_DIR = path.join(os.homedir(), ".9remote", "bin");
const BINARY_NAME = "cloudflared";
const IS_WINDOWS = os.platform() === "win32";
const BIN_NAME = IS_WINDOWS ? `${BINARY_NAME}.exe` : BINARY_NAME;
const BIN_PATH = path.join(BIN_DIR, BIN_NAME);
// Legacy PID file — kept for one-time cleanup of installs from older versions
const LEGACY_PID_FILE = path.join(os.homedir(), ".9remote", "cloudflared.pid");

let isIntentionalShutdown = false;
// Track current child PID to ignore exit events from superseded processes.
let currentChildPid = null;

// Pin stable version — avoid "latest" renaming/breakage
const CLOUDFLARED_VERSION = "2026.6.1";
const GITHUB_BASE_URL = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}`;

function checkInternet() {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    socket.setTimeout(TUNNEL_CONFIG.internetCheckTimeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    try {
      socket.connect(TUNNEL_CONFIG.internetCheckPort, TUNNEL_CONFIG.internetCheckHost);
    } catch {
      finish(false);
    }
  });
}

async function waitForInternet() {
  isWaitingForInternet = true;
  try {
    let attempt = 0;
    while (true) {
      attempt++;
      if (await checkInternet()) return;
      await new Promise((r) => setTimeout(r, computeDelay(RETRY_CONFIG.internet, attempt)));
    }
  } finally {
    isWaitingForInternet = false;
  }
}

// Schedule a tunnel restart with single-flight debounce.
async function scheduleRestart(arg, reason) {
  if (!restartCallback) {
    logger.warn("No restartCallback registered — skip");
    return;
  }
  if (restartInFlight) {
    return;
  }
  // Debounce: collapse bursts (network change + exit handler) within 5s window
  if (Date.now() - lastScheduleAt < SCHEDULE_DEBOUNCE_MS) {
    return;
  }
  lastScheduleAt = Date.now();
  restartInFlight = true;
  try {
    await waitForInternet();
    const delay = computeDelay(RETRY_CONFIG.tunnelRestart, restartFailCount + 1);
    await new Promise((r) => setTimeout(r, delay));
    await restartCallback(arg);
    restartFailCount = 0;
    lastScheduleAt = 0;
  } catch (err) {
    restartFailCount++;
    logger.error(`restart failed (#${restartFailCount}): ${err?.message || err}`);
    // Re-queue next attempt asynchronously to avoid recursion stack growth
    setImmediate(() => {
      restartInFlight = false;
      scheduleRestart(arg, "retry after fail");
    });
    return;
  } finally {
    restartInFlight = false;
  }
}

const PLATFORM_MAPPINGS = {
  darwin: {
    x64: "cloudflared-darwin-amd64.tgz",
    arm64: "cloudflared-darwin-arm64.tgz"
  },
  win32: {
    x64: "cloudflared-windows-amd64.exe"
  },
  linux: {
    x64: "cloudflared-linux-amd64",
    arm64: "cloudflared-linux-arm64"
  }
};

function getDownloadUrl() {
  const platform = os.platform();
  const arch = os.arch();

  const platformMapping = PLATFORM_MAPPINGS[platform];
  if (!platformMapping) {
    throw new Error(`Unsupported platform: ${platform}`);
  }

  const binaryName = platformMapping[arch];
  if (!binaryName) {
    throw new Error(`Unsupported architecture: ${arch} for platform ${platform}`);
  }

  return `${GITHUB_BASE_URL}/${binaryName}`;
}

// Emit progress at most every N ms to avoid render thrash
const PROGRESS_THROTTLE_MS = 150;

async function downloadFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);

    https.get(url, (response) => {
      if ([301, 302].includes(response.statusCode)) {
        file.close();
        fs.unlinkSync(dest);
        downloadFile(response.headers.location, dest, onProgress).then(resolve).catch(reject);
        return;
      }

      if (response.statusCode !== 200) {
        file.close();
        fs.unlinkSync(dest);
        reject(new Error(`Download failed with status ${response.statusCode}`));
        return;
      }

      const total = parseInt(response.headers["content-length"] || "0", 10);
      let received = 0;
      let lastEmit = 0;
      let lastPercent = -1;

      response.on("data", (chunk) => {
        received += chunk.length;
        if (!onProgress || !total) return;
        const now = Date.now();
        const percent = Math.min(100, Math.floor((received / total) * 100));
        if (percent !== lastPercent && now - lastEmit >= PROGRESS_THROTTLE_MS) {
          lastEmit = now;
          lastPercent = percent;
          onProgress(percent);
        }
      });

      response.pipe(file);

      file.on("finish", () => {
        if (onProgress && total) onProgress(100);
        file.close(() => resolve(dest));
      });

      file.on("error", (err) => {
        file.close();
        fs.unlinkSync(dest);
        reject(err);
      });
    }).on("error", (err) => {
      file.close();
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      reject(err);
    });
  });
}

export async function ensureCloudflared(onProgress) {
  if (!fs.existsSync(BIN_DIR)) {
    fs.mkdirSync(BIN_DIR, { recursive: true });
  }

  if (fs.existsSync(BIN_PATH)) {
    if (!IS_WINDOWS) {
      fs.chmodSync(BIN_PATH, "755");
    }
    return BIN_PATH;
  }

  const url = getDownloadUrl();
  const isArchive = url.endsWith(".tgz");
  const downloadDest = isArchive ? path.join(BIN_DIR, "cloudflared.tgz") : BIN_PATH;

  try {
    onProgress?.({ phase: "download", percent: 0 });
    await downloadFile(url, downloadDest, (percent) => {
      onProgress?.({ phase: "download", percent });
    });

    await verifyCloudflaredSha256(url, downloadDest);

    if (isArchive) {
      onProgress?.({ phase: "extract" });
      execSync(`tar -xzf "${downloadDest}" -C "${BIN_DIR}"`, { stdio: "pipe", windowsHide: true });
      fs.unlinkSync(downloadDest);
    }

    if (!IS_WINDOWS) {
      fs.chmodSync(BIN_PATH, "755");
    }

    return BIN_PATH;
  } catch (error) {
    try { if (fs.existsSync(downloadDest)) fs.unlinkSync(downloadDest); } catch {}
    console.error("Failed to download cloudflared:", error.message);
    throw error;
  }
}

// Fetch text content via https (no redirect handling needed for raw release files)
function fetchText(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if ([301, 302].includes(res.statusCode)) return fetchText(res.headers.location).then(resolve).catch(reject);
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      let buf = "";
      res.on("data", (c) => (buf += c));
      res.on("end", () => resolve(buf));
    }).on("error", reject);
  });
}

async function verifyCloudflaredSha256(downloadUrl, filePath) {
  const filename = path.basename(downloadUrl);
  let manifest;
  // Soft verify: manifest unavailable (cloudflare no longer publishes it) → skip, trust HTTPS
  try {
    manifest = await fetchText(`${GITHUB_BASE_URL}/sha256sum.txt`);
  } catch (e) {
    logger.warn(`sha256 manifest unavailable (${e.message}), skipping verify`);
    return;
  }
  const line = manifest.split("\n").find((l) => l.includes(filename));
  if (!line) {
    logger.warn(`No sha256 entry for ${filename}, skipping verify`);
    return;
  }
  const expected = line.trim().split(/\s+/)[0];
  const { createHash } = await import("crypto");
  const actual = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  if (actual !== expected) throw new Error(`Integrity check failed: SHA256 mismatch (expected ${expected}, got ${actual})`);
}

const LOG_IGNORE = [
  "INF Starting tunnel",
  "INF Version",
  "GOOS:",
  "Settings:",
  "Autoupdate frequency",
  "Generated Connector",
  "Initial protocol",
  "ICMP proxy",
  "Created ICMP",
  "Starting metrics server",
  "curve preferences",
  "Updated to new configuration"
];

function adoptTunnelUrl(tunnelUrl) {
  activeTunnelUrl = tunnelUrl;
  tunnelReadyAt = Date.now();
  // Reset failure streak so previous tunnel failures do not affect the new one.
  edgeFailStreak = 0;
  edgeProbeAt = 0;
  everReachable = false;
}

export function getActiveTunnelUrl() { return activeTunnelUrl; }

export function markTunnelReachable(tunnelUrl) {
  if (tunnelUrl !== activeTunnelUrl) return;
  everReachable = true;
  unreachableGiveUps = 0;
}

/** What to do with a tunnel whose public address does not answer: "keep" or "replace". */
export function unreachableVerdict({ conns, everReachable: reached, ageMs, giveUps }) {
  if (reached) return conns > 0 ? "keep" : "replace";
  const grace = TUNNEL_DNS.graceMs[Math.min(giveUps, TUNNEL_DNS.graceMs.length - 1)];
  // Only a definite zero says the edge is gone; unknown (null) is no reason to ask for another address.
  if (conns === 0) return "replace";
  return ageMs < grace ? "keep" : "replace";
}

// A probe says nothing about an address that is not in DNS yet; the edge connection does.
async function waitingForDns() {
  if (everReachable || !activeTunnelUrl) return false;
  const conns = await readyConnections(TUNNEL_CONFIG.readyTimeoutMs);
  return conns > 0 && Date.now() - tunnelReadyAt < TUNNEL_DNS.graceMs[0];
}

/** Ends this child for good: its exit must not schedule a replacement. */
export function discardTunnel(child) {
  if (!child?.pid) return;
  if (currentChildPid === child.pid) {
    currentChildPid = null;
    activeTunnelUrl = null;
    clearPid("cloudflared");
  }
  killPid(child.pid);
}

export async function spawnQuickTunnel(localPort, onUrlUpdate = null, onRestart = null) {
  // Asking again while Cloudflare is refusing only prolongs the refusal.
  const limitedUntil = rateLimitedUntil();
  if (onRestart) restartCallback = onRestart;
  if (limitedUntil) throw rateLimitError(limitedUntil);

  const binaryPath = await ensureCloudflared();

  // Sweep leftover cloudflared processes from previous runs.
  sweepStaleTunnels(binaryPath);

  currentRestartArg = localPort;

  // Use temp config to avoid conflicting with ~/.cloudflared/config.yml
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "9remote-quick-"));
  const configPath = path.join(configDir, "config.yml");
  fs.writeFileSync(configPath, "# quick-tunnel\n", "utf8");

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { fs.rmSync(configDir, { recursive: true, force: true }); } catch { }
  };

  const child = spawn(
    binaryPath,
    ["tunnel", "--url", `http://localhost:${localPort}`, "--config", configPath, "--no-autoupdate", "--protocol", "http2"],
    { detached: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
  );

  writePid("cloudflared", child.pid);
  currentChildPid = child.pid;
  isIntentionalShutdown = false;

  return new Promise((resolve, reject) => {
    let resolved = false;
    let lastUrl = null;
    let lastOutput = "";
    let hostPoll = null;
    const outputTail = () => lastOutput.trim().split("\n").slice(-5).join(" | ") || "(empty)";

    const timeout = setTimeout(() => {
      if (resolved) return;
      resolved = true;
      clearInterval(hostPoll);
      cleanup();
      // Kill superseded child on timeout to prevent zombie process accumulation.
      if (currentChildPid === child.pid) currentChildPid = null;
      try { child.kill("SIGKILL"); } catch {}
      clearPid("cloudflared");
      reject(new Error(`Quick tunnel gave no address in ${TUNNEL_CONFIG.spawnTimeoutMs / 1000}s, output: ${outputTail()}`));
    }, TUNNEL_CONFIG.spawnTimeoutMs);

    const acceptUrl = (tunnelUrl) => {
      if (tunnelUrl === lastUrl) return;
      const first = !resolved;
      if (!first && lastUrl === null) return; // already given up on
      resolved = true;
      lastUrl = tunnelUrl;
      clearInterval(hostPoll);
      adoptTunnelUrl(tunnelUrl);
      if (!first) {
        logger.info(`URL rotated: ${tunnelUrl}`);
        onUrlUpdate?.(tunnelUrl);
        return;
      }
      metricsPort = null; // new process may land on a different metrics port
      clearTimeout(timeout);
      cleanup();
      noteTunnelCreated();
      startNetworkMonitor();
      logger.info(`tunnel ready: ${tunnelUrl}`);
      resolve({ child, tunnelUrl });
    };

    // The log line is not the only source: cloudflared also serves its hostname on its metrics port.
    const pollHost = (port) => {
      if (hostPoll || resolved) return;
      hostPoll = setInterval(async () => {
        const url = quickTunnelUrlFromHost(await fetchQuickTunnelHost(port, TUNNEL_CONFIG.readyTimeoutMs));
        if (!url || resolved) return;
        logger.warn(`tunnel address missing from the log, read from cloudflared: ${outputTail()}`);
        acceptUrl(url);
      }, TUNNEL_CONFIG.hostPollMs);
    };

    const handleLine = (line) => {
      lastOutput = `${lastOutput}${line}\n`.slice(-4096);
      const port = parseMetricsPort(line);
      if (port) pollHost(port);
      const tunnelUrl = parseQuickTunnelUrl(line);
      if (tunnelUrl) acceptUrl(tunnelUrl);
    };

    const readers = [child.stdout, child.stderr].map((stream) => {
      const reader = createLineReader(handleLine);
      stream.setEncoding("utf8");
      stream.on("data", reader.push);
      return reader;
    });

    child.on("error", (err) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      clearInterval(hostPoll);
      cleanup();
      reject(err);
    });

    // "close", not "exit": the last lines (the reason it quit) may still be in the pipe on exit.
    child.on("close", (code, signal) => {
      readers.forEach((r) => r.flush());
      clearInterval(hostPoll);
      cleanup();
      // Ignore exit from superseded child (timed out or replaced).
      const superseded = currentChildPid !== child.pid;
      const quiet = isIntentionalShutdown || superseded;
      logger.info(`cloudflared exited (intentional=${isIntentionalShutdown} superseded=${superseded})`);
      if (!quiet) setLastStatus("unreachable");
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        // Reject only; caller retry loop handles respawn to avoid duplicate processes.
        if (!superseded) currentChildPid = null;
        if (isRateLimitOutput(lastOutput)) return reject(rateLimitError(noteRateLimited()));
        reject(new Error(`cloudflared exited (code=${code}, signal=${signal}) output: ${outputTail()}`));
        return;
      }
      if (!quiet) {
        scheduleRestart(localPort, `quick tunnel exit code ${code}`);
      }
    });
  });
}

export async function spawnCloudflared(tunnelToken, onRestart = null) {
  const binaryPath = await ensureCloudflared();

  if (onRestart) restartCallback = onRestart;
  currentRestartArg = tunnelToken;

  const child = spawn(binaryPath, ["tunnel", "run", "--token", tunnelToken], {
    detached: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });

  isIntentionalShutdown = false;

  // Wait for 4 connections before resolving (tunnel is truly ready)
  await new Promise((resolve, reject) => {
    let connectionCount = 0;
    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) { resolved = true; resolve(child); }
    }, 90000);

    const handleLog = (data) => {
      const msg = data.toString().trim();
      if (LOG_IGNORE.some(pattern => msg.includes(pattern))) return;
      if (isIntentionalShutdown) return;
      if (msg.includes("Registered tunnel connection")) {
        connectionCount++;
        if (connectionCount <= 4) {
          process.stdout.write(`\r   Connection ${connectionCount}/4 established`);
          if (connectionCount === 4) {
            process.stdout.write("\n");
            if (!resolved) { resolved = true; clearTimeout(timeout); resolve(child); }
          }
        }
        return;
      }
    };

    child.stdout.on("data", handleLog);
    child.stderr.on("data", handleLog);
    child.on("error", (err) => { if (!resolved) { resolved = true; clearTimeout(timeout); reject(err); } });
    child.on("exit", (code) => { if (!resolved) { resolved = true; clearTimeout(timeout); reject(new Error(`cloudflared exited with code ${code}`)); } });
  });

  child.on("error", (error) => {
    console.error("cloudflared error:", error);
  });

  child.on("exit", (code, signal) => {
    logger.warn(`Cloudflared process exited (code: ${code}, signal: ${signal}, intentional: ${isIntentionalShutdown})`);
    if (isIntentionalShutdown) return;
    scheduleRestart(tunnelToken, `tunnel exit code ${code}${signal ? `/${signal}` : ""}`);
  });

  writePid("cloudflared", child.pid);
  startNetworkMonitor();

  return child;
}

// Windows: taskkill /T /F kills entire process tree; SIGTERM only stops parent
function killPid(pid) {
  if (IS_WINDOWS) {
    try { execSync(`taskkill /PID ${pid} /T /F`, { windowsHide: true, stdio: "ignore" }); } catch {}
  } else {
    try { process.kill(pid, "SIGKILL"); } catch {}
  }
}

// Parse ps / PowerShell output into { pid, args } keeping argv whole for token matching.
export function parsePsOutput(out) {
  if (!out) return [];
  return out.split("\n").flatMap((line) => {
    const m = line.match(/^\s*(\d+)\s+(.+)$/);
    return m ? [{ pid: Number(m[1]), args: m[2].trim() }] : [];
  });
}

// Match only cloudflared launched from our binary with 'tunnel' subcommand.
export function pickStalePids(procs, binaryPath) {
  if (!Array.isArray(procs)) return [];
  return procs
    .filter((p) => {
      if (!p?.args || typeof p.pid !== "number") return false;
      const argv = p.args.split(/\s+/);
      return argv.includes(binaryPath) && argv.includes("tunnel");
    })
    .map((p) => p.pid);
}

function listOurTunnelPids(binaryPath) {
  try {
    const out = IS_WINDOWS
      ? execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'Name=\\'cloudflared.exe\\'' | ForEach-Object { \\"$($_.ProcessId) $($_.CommandLine)\\"" }"`,
        { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      )
      : execSync("ps -eo pid=,args=", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return pickStalePids(parsePsOutput(out), binaryPath);
  } catch {
    return [];
  }
}

// Kill stale cloudflared processes from prior runs to free edge connections.
export function sweepStaleTunnels(binaryPath) {
  const pids = listOurTunnelPids(binaryPath);
  for (const pid of pids) {
    if (pid === process.pid) continue;
    logger.info(`killing leftover cloudflared pid=${pid}`);
    killPid(pid);
  }
  return pids;
}

// Find cloudflared PIDs holding TCP to localhost:port — filtered by image name to avoid false positives
function killCloudflaredByPort(port) {
  try {
    let pids = [];
    if (IS_WINDOWS) {
      const ps = `Get-NetTCPConnection -LocalPort ${port} -State Established -ErrorAction SilentlyContinue | Where-Object { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Name -eq 'cloudflared' } | Select-Object -ExpandProperty OwningProcess -Unique`;
      const out = execSync(`powershell -NoProfile -Command "${ps}"`, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      pids = out.split(/\r?\n/).map((s) => +s.trim()).filter(Boolean);
    } else {
      const out = execSync(
        `lsof -nP -iTCP:${port} -sTCP:ESTABLISHED 2>/dev/null | awk '/cloudflar/ {print $2}' | sort -u`,
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      pids = out.split("\n").map((s) => +s.trim()).filter(Boolean);
    }
    for (const p of new Set(pids)) { killPid(p); }
  } catch {}
}

export function killCloudflared() {
  if (killInFlight) return;
  killInFlight = true;
  try {
    // One-time legacy PID file cleanup
    try {
      if (fs.existsSync(LEGACY_PID_FILE)) {
        const legacyPid = parseInt(fs.readFileSync(LEGACY_PID_FILE, "utf8"));
        if (Number.isFinite(legacyPid)) {
          isIntentionalShutdown = true;
          killPid(legacyPid);
        }
        fs.unlinkSync(LEGACY_PID_FILE);
      }
    } catch {}

    const pid = readPid("cloudflared");
    isIntentionalShutdown = true;
    currentChildPid = null;
    if (pid) {
      killPid(pid);
      clearPid("cloudflared");
    }

    killCloudflaredByPort(SERVER_PORT);
  } finally {
    setTimeout(() => { killInFlight = false; }, 2000);
  }
}

// Check if a managed tunnel is currently running with an active URL.
export function hasLiveTunnel() {
  if (!activeTunnelUrl) return false;
  const pid = readPid("cloudflared");
  return !!pid && isAlive(pid);
}

export function resetRestartCounter() {
  restartFailCount = 0;
  restartInFlight = false;
  restartCallback = null;
  currentRestartArg = null;
  activeTunnelUrl = null;
  edgeFailStreak = 0;
  edgeProbeAt = 0;
  metricsPort = null;
  stopNetworkMonitor();
}

// Skip virtual/transient interfaces that flap during boot, sleep, or VPN connect
const VIRTUAL_IFACE_REGEX = /^(utun|awdl|llw|anpi|bridge|gif|stf|ipsec|ap|tun|tap|vmnet|veth|docker)/i;

function getNetworkFingerprint() {
  const interfaces = os.networkInterfaces();
  const active = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    if (VIRTUAL_IFACE_REGEX.test(name)) continue;
    for (const addr of addrs) {
      if (!addr.internal && addr.family === "IPv4") {
        active.push(`${name}:${addr.address}`);
      }
    }
  }

  return active.sort().join("|");
}

// Poll physical interface fingerprint to detect network changes without periodic pings.
function startNetworkMonitor() {
  if (networkMonitorInterval) return;

  lastNetworkState = getNetworkFingerprint();
  lastTickAt = Date.now();

  networkMonitorInterval = setInterval(async () => {
   try {
    // Track tick gap before early returns to avoid false sleep detection.
    const now = Date.now();
    const gap = now - lastTickAt;
    lastTickAt = now;

    if (isWaitingForInternet || restartInFlight) return;
    if (!restartCallback || currentRestartArg == null) return;

    // Sleep/wake detected via tick gap; probe before killing since it may auto-reconnect.
    if (gap > SLEEP_DETECT_MS) {
      logger.info(`Sleep/wake detected (gap=${gap}ms)`);
      if (activeTunnelUrl) {
        let survived = false;
        for (let i = 0; i < 3; i++) {
          const probe = await probeTunnelOnce(activeTunnelUrl);
          if (probe.ok || await waitingForDns()) { survived = true; break; }
          if (i < 2) await new Promise((r) => setTimeout(r, 3000));
        }
        if (survived) { return; }
        logger.info("tunnel unresponsive after sleep → restarting");
      }
      setLastStatus("unreachable");
      killCloudflared();
      scheduleRestart(currentRestartArg, "woke from sleep");
      return;
    }

    const current = getNetworkFingerprint();
    const fingerprintChanged = current !== lastNetworkState;
    lastNetworkState = current;

    // Liveness watchdog — catches cases where exit-restart chain stopped
    const pid = readPid("cloudflared");
    const cloudflaredDead = !pid || !isAlive(pid);

    if (!fingerprintChanged && !cloudflaredDead) {
      // Probe edge periodically; require consecutive failures to avoid killing on transient DNS hiccups.
      if (activeTunnelUrl && tunnelReadyAt
          && Date.now() - tunnelReadyAt > NETWORK_CHANGE_COOLDOWN_MS
          && now - edgeProbeAt >= TUNNEL_CONFIG.edgeProbeIntervalMs) {
        edgeProbeAt = now;
        const probe = await probeTunnelOnce(activeTunnelUrl);
        if (probe.ok) {
          edgeFailStreak = 0;
          markTunnelReachable(activeTunnelUrl);
        } else if (++edgeFailStreak >= TUNNEL_CONFIG.edgeProbeFailureThreshold) {
          // Verify with cloudflared metrics before killing: do not restart if edge connections are still held.
          const conns = await readyConnections(TUNNEL_CONFIG.readyTimeoutMs);
          const verdict = unreachableVerdict({ conns, everReachable, ageMs: Date.now() - tunnelReadyAt, giveUps: unreachableGiveUps });
          if (verdict === "keep") {
            logger.info(`edge probe failing (${probe.dnsCode ?? probe.httpStatus ?? "no response"}) but cloudflared holds ${conns ?? "unknown"} connection(s) — not restarting`);
            edgeFailStreak = 0;
            return;
          }
          if (!everReachable) unreachableGiveUps++;
          logger.warn(`tunnel unreachable but cloudflared alive — edge lost after ${edgeFailStreak} probes (ready=${conns ?? "unknown"}), restarting`);
          edgeFailStreak = 0;
          setLastStatus("unreachable");
          killCloudflared();
          scheduleRestart(currentRestartArg, "tunnel unreachable (edge lost)");
        } else {
          logger.debug(`edge probe failed (${edgeFailStreak}/${TUNNEL_CONFIG.edgeProbeFailureThreshold}) — ${probe.dnsCode ?? probe.httpStatus ?? "no response"}`);
        }
      }
      return;
    }

    // Cooldown: skip network-change kill within 30s of tunnel ready (avoids killing during DHCP stabilization)
    if (fingerprintChanged && !cloudflaredDead && tunnelReadyAt && Date.now() - tunnelReadyAt < NETWORK_CHANGE_COOLDOWN_MS) {
      return;
    }

    if (fingerprintChanged) logger.info("Network change detected");
    if (cloudflaredDead) logger.warn("cloudflared not alive — watchdog");
    setLastStatus("unreachable");

    // Wait briefly for network to stabilize (DHCP, RA, VPN auto-connect)
    await new Promise((r) => setTimeout(r, TUNNEL_CONFIG.networkRestoreDelayMs));

    if (!(await checkInternet())) return;

    // Smart kill: probe twice (2s gap) — avoid false negatives during network handoff
    if (fingerprintChanged && !cloudflaredDead && activeTunnelUrl) {
      let survived = false;
      for (let i = 0; i < 2; i++) {
        const probe = await probeTunnelOnce(activeTunnelUrl);
        if (probe.ok || await waitingForDns()) { survived = true; break; }
        if (i === 0) await new Promise((r) => setTimeout(r, 2000));
      }
      if (survived) {
        logger.info("Tunnel survived network change, skip restart");
        return;
      }
    }

    if (fingerprintChanged && !cloudflaredDead) killCloudflared();
    scheduleRestart(currentRestartArg, fingerprintChanged ? "network change" : "liveness watchdog");
   } catch (err) {
     logger.error(`network monitor tick failed: ${err?.message || err}`);
   }
  }, TUNNEL_CONFIG.networkCheckIntervalMs);
}

function stopNetworkMonitor() {
  if (networkMonitorInterval) {
    clearInterval(networkMonitorInterval);
    networkMonitorInterval = null;
  }
  lastNetworkState = null;
}
