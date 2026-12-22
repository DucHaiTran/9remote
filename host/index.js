/**
 * Server entry point - config-driven HTTP router + Socket.IO
 */

import "./lib/stdioGuard.js";
import "./lib/agentEnvGuard.js";
import { createServer, request as httpRequest } from "http";
import { execFile, execSync, spawn } from "child_process";
import { readFileSync, existsSync, statSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath, parse } from "url";
import chalk from "chalk";

import { createRouter, jsonOk, jsonErr } from "./lib/router.js";
import { STEP, browserFetch, PERMISSION_POLL_MS, NPM_REGISTRY_URL, hideDockIcon, MCP, WEB_STATIC_PORT } from "./lib/constants.js";
import { MIME_TYPES, cacheControlFor, hasDotDot, hasWebExport, resolveWebFile, startWebStaticServer } from "./lib/webStatic.js";
import { initLogger, createLogger } from "./lib/logger.js";

hideDockIcon();
initLogger();
const logger = createLogger("server");
import { startTransportServer, getIO } from "./transport/server.js";
import { initializeTerminal } from "./features/terminal/terminalSocket.js";
import { matchesLocalKey } from "./cli/utils/apiKey.js";
import { generateLocalToken } from "./lib/localToken.js";
import { isNewerVersion } from "./cli/utils/updateChecker.js";

import { handleBrowserUsePost } from "./features/browserUse/browserUseSocket.js";
import { attachBrowserRelay } from "./features/browserUse/extRelay.js";
import { closeAllBrowsers } from "./features/browser/browserEngine.js";
import {
  loadUiState, loadDesktopState, refreshPermissionsAsync, pushUiEvent, setRemoteAvailable,
  handleSseEvents, handleStateGet, handleStatePost,
  handleStop, handleStart, handleRetryTunnel, handleStopTunnel, handleShutdown,
  handleConnections, handleDesktopToggle, handleRtcToggle, handleLogsGet, handleLogsClear,
  handlePermissionsGet, handlePermissionsRequest,
  handleAutoStartGet, handleAutoStartPost,
  handleLocalToken, handleUpdate, setUpdateInfo, getUpdateInfo, updateUiState,
} from "./api/ui.js";
import { broadcastServerInfo, setConnectCheckHandler } from "./features/terminal/terminalSocket.js";
import { UPDATE } from "./cli/config.js";
import { handleOneTimeKey, handleRegenerate, handleSignalingRetry } from "./api/key.js";
import { handleApprove, handleReject, handlePending, handleApproved, handleRemove, handleDisconnect, handleRejected, handleApproveRejected, handleClearRejected, handleGetAutoApprove, handleSetAutoApprove, handleSetLabel } from "./api/device.js";
import { handleNotifyPost, handleNotifyGet } from "./api/notify.js";
import { handleMcpPost } from "./api/mcp.js";
import { handleSleepInhibitGet, handleSleepInhibitPost } from "./api/sleepInhibit.js";
import { handleRemoteEnabledGet, handleRemoteEnabledPost } from "./api/remote.js";
import { handleDesktopUnlockGet, handleDesktopUnlockInstall, handleDesktopUnlockType, handleDesktopUnlockUninstall } from "./api/desktopUnlock.js";
import { handleSessionsList, handleSessionDelete } from "./api/sessions.js";
import { handleSystemStats } from "./api/system.js";
import { handleDownloadLink } from "./features/fileExplorer/transfer/downloadLinks.js";
import { DOWNLOAD_LINK_PREFIX } from "./features/fileExplorer/constants.js";
import * as sleepInhibitor from "./lib/sleepInhibitor.js";
import { loadSettings, loadKey } from "./cli/utils/state.js";
import { REMOTE_CONFIG } from "./features/remote/REMOTE_CONFIG.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const IS_DEV = process.env.NREMOTE_ENV === "development";
const VITE_PORT = 5173;

const UI_DIST = [
  join(__dirname, "dist", "ui"),
  join(__dirname, "ui", "dist"),
  join(__dirname, "ui"),
].find((d) => existsSync(d)) || join(__dirname, "dist", "ui");

const WEB_DIST = [
  join(__dirname, "dist", "web"),
  join(__dirname, "web"),
  join(__dirname, "..", "web", "out"),
].find((d) => existsSync(d)) || UI_DIST;

// ── Static / Dev helpers ─────────────────────────────────────────

function proxyToVite(req, res, fallbackFn) {
  const proxy = httpRequest(
    { hostname: "localhost", port: VITE_PORT, path: req.url, method: req.method, headers: req.headers },
    (proxyRes) => { res.writeHead(proxyRes.statusCode, proxyRes.headers); proxyRes.pipe(res); }
  );
  proxy.on("error", () => fallbackFn ? fallbackFn() : (() => { res.writeHead(502); res.end("Vite dev server not ready"); })());
  req.pipe(proxy);
}

function serveStatic(res, filePath, { frameable = false } = {}) {
  if (!existsSync(filePath)) return false;
  try {
    const stat = statSync(filePath);
    if (stat.isDirectory()) {
      const indexFile = join(filePath, "index.html");
      if (existsSync(indexFile)) return serveStatic(res, indexFile, { frameable });
      return false;
    }
    const ext = extname(filePath);
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    res.setHeader("Content-Type", mime);
    // The agent-served pages auto-log-in and can drive a shell — they must
    // never be framable by another origin (clickjacking + keystroke injection).
    // The sites host is the exception: its shell is framed by the app on
    // purpose, and it holds no credential of its own to be framed for.
    if (ext === ".html" && !frameable) res.setHeader("X-Frame-Options", "SAMEORIGIN");
    // A caller that already decided this file's caching (the sites host) keeps it.
    if (!res.hasHeader("Cache-Control")) {
      res.setHeader("Cache-Control", cacheControlFor(filePath));
    }
    res.writeHead(200);
    res.end(readFileSync(filePath));
    return true;
  } catch {
    return false;
  }
}

// The built web app on its own LAN port. Optional: a taken port or a checkout without a web
// build must not stop the host. NREMOTE_WEB_PORT moves it, 0 turns it off.
async function startWebStatic() {
  const webPort = Number(process.env.NREMOTE_WEB_PORT ?? WEB_STATIC_PORT);
  if (!webPort || !hasWebExport(WEB_DIST)) return;
  try {
    await startWebStaticServer({ root: WEB_DIST, port: webPort });
    logger.info(`static web on port ${webPort}`);
  } catch (err) {
    logger.warn(`static web port ${webPort} not started: ${err?.message || err}`);
  }
}

async function checkForUpdate(currentVersion) {
  try {
    const res = await browserFetch(NPM_REGISTRY_URL);
    if (!res.ok) return;
    const { version } = await res.json();
    if (version && isNewerVersion(currentVersion, version)) {
      setUpdateInfo({ version });
      pushUiEvent("updateAvailable", { version });
      broadcastServerInfo();
      return;
    }
    // Registry is not ahead (fresh install, yanked/rolled-back release) — clear
    // the standing notice. Without this the flag could only ever turn ON, so a
    // client reconnecting to this process would keep showing the update pill.
    if (getUpdateInfo()) {
      setUpdateInfo(null);
      broadcastServerInfo();
    }
  } catch { /* non-critical */ }
}

// Re-check on web connect, debounced so many tabs/reconnects don't spam the registry
let lastConnectCheckAt = 0;
function checkForUpdateOnConnect(currentVersion) {
  const now = Date.now();
  if (now - lastConnectCheckAt < UPDATE.connectCheckDebounceMs) return;
  lastConnectCheckAt = now;
  checkForUpdate(currentVersion);
}

// ── Codespace handler ────────────────────────────────────────

function handleCodespaceStop(req, res) {
  if (process.env.CODESPACES !== "true") { jsonErr(res, 400, "Not running on Codespaces"); return; }
  const name = process.env.CODESPACE_NAME;
  if (!name) { jsonErr(res, 400, "Codespace name not found"); return; }
  const io = getIO();
  if (io) io.emit("codespace:stopping");
  jsonOk(res, { success: true, message: "Stopping codespace..." });
  setTimeout(() => execFile("gh", ["codespace", "stop", "-c", name], { windowsHide: true }), 500);
}

// ── Key verification (pre-login) ──────────────────────────────────────────

/**
 * Answer "is this the right TAIL?" before the client commits to a session.
 *
 * The Worker cannot answer it — it holds only the HEAD, deliberately — so the
 * question has to reach the agent, and this is the cheapest road there: one
 * request over the tunnel, no socket, no session, nothing to tear down if the
 * answer is no. It exists so a wrong key is refused AT THE LOGIN SCREEN rather
 * than after the user has been sent to a workspace they cannot use.
 *
 * It is a convenience, not the gate. The real check still happens on every
 * connection (lib/deviceAuth.admissionGate): a client could skip this endpoint
 * entirely and would get exactly as far. That is why answering it is safe —
 * it reveals nothing a connection attempt would not, and it is rate-limited by
 * the same counter, so it cannot be used to guess faster than connecting can.
 */
async function handleVerifyKey(req, res) {
  const { parseJsonBody } = await import("./lib/router.js");
  const data = await parseJsonBody(req, res);
  if (!data) return;

  const { verifyPresentedTail } = await import("./lib/deviceAuth.js");
  const result = verifyPresentedTail({ tail: data.tail, tempKey: data.tempKey });
  if (result.ok) { jsonOk(res, { ok: true }); return; }
  // logger, not pushUiLog: the SSE-only push is lost to any UI that opens
  // after the attempt, while the logger line persists (file + /logs + SSE).
  const ip = req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown";
  if (data.tempKey && data.tail) {
    // One strike, same as a carrier proof: a wrong TAIL on the LIVE code burned
    // it above, so the UI must stop showing a key that can never work again.
    // pairingUsed blocks the auto-mint — a fresh code is a deliberate host action.
    if (result.burned) {
      logger.warn(`wrong one-time code TAIL (${ip}) — code burned, clearing from UI`);
      const { clearOneTimeKey } = await import("./api/ui.js");
      clearOneTimeKey();
    } else {
      // Stale code rejected without burning — the live code on screen still works.
      logger.warn(`stale one-time code TAIL (${ip}) — code still live`);
    }
  } else if (data.tempKey) {
    logger.warn(`wrong one-time code TAIL (${ip}) — no TAIL presented, code still live`);
  } else {
    logger.warn(`wrong API-key TAIL (${ip}) — rejected`);
  }
  // The delay is the rate limiter's, applied here as it is on a connection:
  // guessing must not be cheaper through this door than through that one.
  setTimeout(() => jsonOk(res, { ok: false, reason: result.reason }), result.penaltyMs || 0);
}

// ────────────────────────────────────────────────────────────────────────────
// ROUTE TABLE — single source of truth for all HTTP endpoints
// public: true = accessible via tunnel, false/omit = localhost-only
// ────────────────────────────────────────────────────────────────────────────

const ROUTES = [
  // Public routes (accessible via tunnel)
  // Token-authed file download (token minted over an admitted socket — see downloadLinks.js)
  { path: `${DOWNLOAD_LINK_PREFIX}*`, method: "GET", public: true, handler: handleDownloadLink },
  { path: "/api/health",           method: "GET",  public: true, handler: (req, res) => jsonOk(res, { status: "ok", timestamp: Date.now() }) },
  { path: "/api/version",          method: "GET",  public: true, handler: (req, res) => {
    const version = typeof __CLI_VERSION__ !== "undefined"
      ? __CLI_VERSION__
      : JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")).version;
    res.setHeader("Cache-Control", "no-store");
    jsonOk(res, { version });
  }},
  { path: "/api/notify",           method: "POST", public: true, handler: handleNotifyPost },
  { path: "/api/notify",           method: "GET",  public: true, handler: handleNotifyGet },

  // UI state & SSE (localhost-only)
  { path: "/api/ui/events",        method: "GET",  handler: handleSseEvents },
  { path: "/api/local-token",      method: "GET",  handler: handleLocalToken },
  // MCP: the AI CLI runs on this host, so the endpoint stays localhost-only (+ bearer token)
  { path: MCP.PATH,                method: "POST", handler: handleMcpPost },
  { path: "/api/browser-use",      method: "POST", handler: handleBrowserUsePost },
  { path: "/api/ui/state",         method: "GET",  handler: handleStateGet },
  { path: "/api/ui/state",         method: "POST", handler: handleStatePost },
  { path: "/api/ui/stop",          method: "POST", handler: handleStop },
  { path: "/api/ui/start",         method: "POST", handler: handleStart },
  { path: "/api/ui/retry-tunnel",  method: "POST", handler: handleRetryTunnel },
  { path: "/api/ui/stop-tunnel",   method: "POST", handler: handleStopTunnel },
  { path: "/api/ui/shutdown",      method: "POST", handler: handleShutdown },
  { path: "/api/update",           method: "POST", handler: handleUpdate },
  { path: "/api/system/stats",     method: "GET",  handler: handleSystemStats },

  // Key management (localhost-only)
  { path: "/api/key/one-time",     method: "POST", handler: handleOneTimeKey },
  { path: "/api/key/regenerate",   method: "POST", handler: handleRegenerate },
  { path: "/api/signaling/retry",  method: "POST", handler: handleSignalingRetry },

  // Device approval (localhost-only)
  { path: "/api/device/approve",        method: "POST", handler: handleApprove },
  { path: "/api/device/reject",         method: "POST", handler: handleReject },
  { path: "/api/device/pending",        method: "GET",  handler: handlePending },
  { path: "/api/device/approved",       method: "GET",  handler: handleApproved },
  { path: "/api/device/rejected",       method: "GET",  handler: handleRejected },
  { path: "/api/device/approve-rejected", method: "POST", handler: handleApproveRejected },
  { path: "/api/device/clear-rejected", method: "POST", handler: handleClearRejected },
  { path: "/api/device/remove",         method: "POST", handler: handleRemove },
  { path: "/api/device/label",          method: "POST", handler: handleSetLabel },
  { path: "/api/device/disconnect",     method: "POST", handler: handleDisconnect },
  { path: "/api/device/auto-approve",   method: "GET",  handler: handleGetAutoApprove },
  { path: "/api/device/auto-approve",   method: "POST", handler: handleSetAutoApprove },

  // System (localhost-only)
  { path: "/api/connections",      method: "GET",  handler: handleConnections },
  { path: "/api/logs",             method: "GET",  handler: handleLogsGet },
  { path: "/api/logs/clear",       method: "POST", handler: handleLogsClear },
  { path: "/api/permissions",      method: "GET",  handler: handlePermissionsGet },
  { path: "/api/permissions/request", method: "POST", handler: handlePermissionsRequest },
  { path: "/api/desktop/toggle",   method: "POST", handler: handleDesktopToggle },
  { path: "/api/ui/rtc-toggle",    method: "POST", handler: handleRtcToggle },
  { path: "/api/autostart",        method: "GET",  handler: handleAutoStartGet },
  { path: "/api/autostart",        method: "POST", handler: handleAutoStartPost },
  { path: "/api/sleep-inhibit",    method: "GET",  handler: handleSleepInhibitGet },
  { path: "/api/sleep-inhibit",    method: "POST", handler: handleSleepInhibitPost },
  { path: "/api/remote/enabled",   method: "GET",  handler: handleRemoteEnabledGet },
  { path: "/api/remote/enabled",   method: "POST", handler: handleRemoteEnabledPost },
  { path: "/api/desktop-unlock",   method: "GET",  handler: handleDesktopUnlockGet },
  { path: "/api/desktop-unlock/install", method: "POST", handler: handleDesktopUnlockInstall },
  { path: "/api/desktop-unlock/uninstall", method: "POST", handler: handleDesktopUnlockUninstall },
  { path: "/api/desktop-unlock/type",    method: "POST", handler: handleDesktopUnlockType },
  { path: "/api/sessions",         method: "GET",  handler: handleSessionsList },
  { path: "/api/sessions/delete",  method: "POST", handler: handleSessionDelete },
  { path: "/api/codespace/stop",   method: "POST", handler: handleCodespaceStop },

  // Proxy session management (tunnel-accessible, requires API key)
  // Pre-login key check — public because the client has no session yet; the
  // TAIL it presents is the credential, and a wrong one is all it gets back.
  { path: "/api/verify-key",       method: "POST", public: true, handler: handleVerifyKey },

];

// ── Server bootstrap ───────────────────────────────────────────────────────

const hostname = "localhost";
const port = parseInt(process.env.PORT || "2208", 10);

// Auto-start Vite dev server in dev mode
let viteProcess = null;
// Kill leaked vite from crashed/hard-killed dev restarts (orphaned → reparented to launchd)
function reapOrphanVite(configPath) {
  if (process.platform === "win32") return;
  try {
    const pids = execSync(`pgrep -f "vite --config ${configPath}"`, { encoding: "utf8" }).trim();
    for (const pid of pids.split("\n").filter(Boolean)) {
      const ppid = execSync(`ps -o ppid= -p ${pid}`, { encoding: "utf8" }).trim();
      if (ppid === "1") { try { process.kill(Number(pid)); } catch {} } // esbuild child dies with vite
    }
  } catch {}
}
function startViteDev() {
  if (!IS_DEV) return;
  const viteConfigPath = join(__dirname, "vite.config.js");
  if (!existsSync(viteConfigPath)) return;
  reapOrphanVite(viteConfigPath);
  // Real JS entry, not .bin/vite: on Windows that is a sh shim node cannot run
  const viteBin = existsSync(join(__dirname, "node_modules", "vite", "bin", "vite.js"))
    ? join(__dirname, "node_modules", "vite", "bin", "vite.js")
    : join(__dirname, "..", "node_modules", "vite", "bin", "vite.js");
  viteProcess = spawn("node", [viteBin, "--config", viteConfigPath], {
    cwd: __dirname,
    stdio: "ignore",
    detached: false,
  });
  viteProcess.on("error", () => {});
  viteProcess.unref();
}

export async function startServer() {
  // Persisted setting overrides default mode. Migrate legacy boolean → mode.
  const settings = loadSettings();
  let mode = settings.sleepInhibitMode;
  if (!mode) {
    if (settings.sleepInhibit === false) mode = "none"; // legacy off → do not block sleep
    else mode = REMOTE_CONFIG.sleepInhibit?.defaultMode || "never";
  }
  sleepInhibitor.setMode(mode);
  // Startup does NOT touch the desktop-unlock worker: no build, no spawn, no
  // stop, no UAC. The AtStartup scheduled task restores the worker after every
  // reboot, and install() rebuilds when the user toggles On — the only two
  // moments where touching it is warranted.
  await initializeTerminal();
  startViteDev();

  // Static file fallback: Agent UI by default, Web Workspace on /workspace* & /_next*
  const staticFallback = (req, res, { pathname }) => {
    if (pathname.startsWith("/api/") || pathname.startsWith("/socket.io")) {
      jsonErr(res, 404, "Not found");
      return;
    }

    // The web workspace is the only UI now — `/` and `/ui` land there. The old
    // dashboard stays reachable only via its own deep paths (e.g. /logs).
    if (pathname === "/" || pathname === "/ui") {
      res.writeHead(302, { Location: "/workspace" });
      res.end();
      return;
    }

    const cleanPath = pathname.replace(/^\//, "");
    // Browsers normalize dot-dot away, so only a raw socket sends it — reject outright.
    if (hasDotDot(cleanPath)) { jsonErr(res, 400, "Bad request"); return; }

    // ── 1. Serve any direct static asset in WEB_DIST (icons, agents, _next, etc.) ──
    if (existsSync(WEB_DIST) && cleanPath) {
      try {
        const directWebPath = join(WEB_DIST, cleanPath);
        if (existsSync(directWebPath) && !statSync(directWebPath).isDirectory()) {
          if (serveStatic(res, directWebPath)) return;
        }
      } catch {}
    }

    // ── 2. Web Workspace routes: /workspace*, /_next*, /login* ────────
    const isWebWorkspace =
      pathname === "/workspace" ||
      pathname.startsWith("/workspace/") ||
      pathname.startsWith("/_next/") ||
      pathname === "/login" ||
      pathname.startsWith("/login/");

    if (isWebWorkspace && existsSync(WEB_DIST)) {
      const webFile = resolveWebFile(WEB_DIST, pathname, { isRsc: req.headers.rsc === "1" });
      if (webFile && serveStatic(res, webFile)) return;

      jsonErr(res, 404, "Not found");
      return;
    }

    // ── 3. Host UI (default for /, /ui, /assets, etc.) ───────────
    const serveHostUi = () => {
      // Strip /ui/ prefix if present
      const uiPath = cleanPath === "ui" || cleanPath === "" ? "index.html" : cleanPath.replace(/^ui\/?/, "");
      const directUiPath = join(UI_DIST, uiPath);
      if (serveStatic(res, directUiPath)) return;
      if (serveStatic(res, join(UI_DIST, "index.html"))) return;
      jsonErr(res, 404, "Not found");
    };

    if (IS_DEV) {
      proxyToVite(req, res, serveHostUi);
      return;
    }
    serveHostUi();
  };

  const router = createRouter(ROUTES, { fallback: staticFallback });

  // CORS is decided inside the router, where the route's public flag is known —
  // a private route must not grant a cross-origin page the right to read it.
  const server = createServer(async (req, res) => {
    await router(req, res);
  });

  generateLocalToken();
  loadUiState();
  loadDesktopState();
  // Server-only boots (dev:server, headless) skip the CLI key path, so the state
  // has no key and the host's own workspace bounces to the landing page.
  const storedKey = loadKey()?.key;
  if (storedKey) updateUiState({ permanentKey: storedKey });
  const refreshPermissionsSafe = () =>
    refreshPermissionsAsync().catch((err) => logger.error(`permission refresh failed: ${err?.message || err}`));
  refreshPermissionsSafe();
  // macOS TCC has no change event — poll to detect permission revoke/grant
  if (process.platform === "darwin") {
    setInterval(refreshPermissionsSafe, PERMISSION_POLL_MS);
  }

  // Extension bridge rides the same HTTP server (own path, loopback + token).
  attachBrowserRelay(server, port);

  await startTransportServer(server);

  // listen() reports bind failures (EADDRINUSE) via "error", not the callback —
  // without this they surface as uncaughtException. Exit so the CLI restarts us.
  server.on("error", (err) => {
    logger.error(`HTTP server error: ${err?.message || err}`);
    if (err?.code === "EADDRINUSE") process.exit(1);
  });

  server.listen(port, (err) => {
    if (err) throw err;
    const version = typeof __CLI_VERSION__ !== "undefined"
      ? __CLI_VERSION__
      : JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")).version;
    checkForUpdate(version);
    setInterval(() => checkForUpdate(version), UPDATE.checkIntervalMs);
    setConnectCheckHandler(() => checkForUpdateOnConnect(version));
    startWebStatic();
  });

  // Graceful shutdown
  let isShuttingDown = false;
  const gracefulShutdown = async (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    sleepInhibitor.stop();
    logger.info(`🛑 Received ${signal}, shutting down gracefully...`);
    const forceExit = setTimeout(() => { logger.error("⚠️  Forced exit"); process.exit(1); }, 5000);
    try {
      server.close(() => logger.info("✓ HTTP server closed"));
      if (viteProcess) { try { viteProcess.kill(); } catch {} }
      const io = getIO();
      if (io) { io.emit("server:shutdown"); io.close(() => logger.info("✓ Socket.IO closed")); }
      // Orphaned Chrome keeps the profile dir locked — the next boot's launch fails.
      // Dev: keep Chrome alive so the next nodemon boot adopts it (tabs/state intact).
      if (process.env.NREMOTE_ENV !== "development") {
        try { await closeAllBrowsers(); } catch { /* best-effort */ }
      }
      await new Promise((r) => setTimeout(r, 500));
      clearTimeout(forceExit);
      logger.info("✅ Server stopped cleanly");
      process.exit(0);
    } catch (error) {
      logger.error(`❌ Error during shutdown: ${error?.message || error}`);
      clearTimeout(forceExit);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  if (process.platform === "win32") process.on("SIGBREAK", () => gracefulShutdown("SIGBREAK"));

  return server;
}

// This file is the server, not the CLI: extra argv means someone (usually an
// agent) tried "node host/index.js <command>" and would boot a second server
// that races the running one. Refuse and point at the real door.
const strayArgv = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (strayArgv.length) {
  logger.error(`host/index.js takes no commands (got: ${strayArgv.join(" ")}) — use \`9remote <command>\``);
  process.exit(1);
}

// Boot failure must be loud + fatal — the parent CLI restarts us with backoff
startServer().catch((err) => {
  logger.error(`Server failed to start: ${err?.stack || err?.message || err}`);
  process.exit(1);
});
