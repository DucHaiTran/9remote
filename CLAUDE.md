# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

9Remote — remote terminal + desktop + file explorer accessible from any phone/browser. Two runtimes talk over a shared transport protocol:

- **`host/`** — Node.js CLI that runs on the user's machine (the "host"). Serves PTY terminals, WebRTC screen streaming, file explorer. Published to npm as `9remote`.
- **`web/`** — Next.js app (React 19) deployed to Cloudflare Workers via OpenNext. The client UI + signaling/session API backed by Cloudflare D1.
- The phone/browser (`web`) connects to the host through a Cloudflare tunnel; `web`'s API only does signaling, auth, and session brokering — the actual terminal/screen data flows host↔client over WS or WebRTC.

npm workspaces: `host`, `web`, `gitbook` (docs site), `desktop` (Tauri wrapper). `expo/` is a separate mobile app (not a workspace).

## Commands

Run from repo root unless noted.

```bash
npm run dev                # host + web together (run-p)
npm run host:dev           # host only, TUI mode
npm run host:dev:ui        # host only, web-UI mode at localhost:2208
npm run web:dev            # web only (Next dev)

npm run host:build         # sync version + build npm pkg (scripts/buildPkg.js, esbuild + obfuscation)
npm run host:publish       # build + npm publish
npm run web:deploy         # deploy web to Cloudflare Workers

npm run pc:dev             # Tauri dev (host UI + native shell)
npm run pc:build           # build host pkg, then sign + notarize the macOS app

npm run secrets:sync       # push web/.dev.vars secrets to Cloudflare (--env=production|dev)
```

Host-local scripts (`cd host`): `npm run dev` (nodemon TUI), `npm run dev:ui` (server + Vite UI), `npm run build:ui` (Vite build of `host/ui`).

### Static web for the host (`localhost:2208/workspace`)
The host serves `/workspace` and `/login` only from a prebuilt static export (`host/dist/web` in the npm package, `web/out` in a source checkout; looked up once at server start). A source checkout has none until it is built, so `/workspace` answers `{"error":"Not found"}` while the rest of 2208 (API, Socket.IO, tunnel) works.
```bash
node scripts/buildWebStatic.mjs                 # web deps from the npm workspace install (npm install --workspace=web)
node scripts/buildWebStatic.mjs --deps <dir>    # web deps installed in <dir>, built in <dir>/mirror
```
Then restart the server. Rebuild after every change in `web/`.
- `--deps <dir>` keeps the ~2 GB of web deps (+ npm cache + `.next` cache) out of the repo, e.g. on another drive (`--deps E:\03.Deps\9remote-web-build`). First run installs them, versions pinned to the root `package-lock.json`.
- **Windows: never link external deps in with junctions/symlinks** (`web/node_modules` → other drive). Windows can refuse to traverse them ("The path cannot be traversed because it contains an untrusted mount point", Node error `UNKNOWN -4094`). `--deps` needs no links: the mirror sits next to `<dir>/node_modules`.
- Windows: `npm run web:dev` / `predev` use `;` and `pkill` (POSIX only); run `npx next dev -H :: -p 2200` from `web/` instead.

### Applying host code changes (no hot reload)
A running host loads its code once at start (`nodemon` only in `host:dev*`; tray/autostart/`9remote` run plain `node`). Restart only what the change touches:

| Changed | Do | Terminals / AI panes survive? |
|---|---|---|
| Server: `host/index.js`, `host/lib/`, `host/features/`, `host/transport/` | Kill the `host/index.js` process; the CLI agent respawns it | Yes (daemon keeps them) |
| PTY daemon: `host/features/terminal/ptyDaemon.js` | Bump `DAEMON_VERSION` (`features/terminal/constants.js`), then restart the server; it replaces the old daemon | **No** |
| CLI agent: `host/cli/` | Quit the agent (tray → Quit), start it again | Yes |
| Host UI: `host/ui/` | Nothing in dev (Vite hot reload) | Yes |
| Web for `2208/workspace`: `web/` | Rebuild the static export (above), then restart the server | Yes |

The deployed web (9remote.cc, `*.pages.dev`) is unaffected by local changes. Windows server-only restart:
`Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'host.index.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`

Installed (npm-global) host, Linux — apply a change end to end:
```bash
# bump root package.json version first, then:
node scripts/syncVersion.js && node scripts/buildWebStatic.mjs && npm run host:build
node scripts/syncLocalAgent.mjs        # copies host/dist into the global 9remote package; bump its package.json version too
kill $(pgrep -f 'node_modules/9remote/dist/server\.cjs' | head -1)   # tray respawns the server
node scripts/deployPages.mjs --skip-build   # optional: push the same web/out to Cloudflare Pages
```
Never `pkill -f` that pattern from a shell: the shell's own command line matches and gets killed.

No test runner is configured. ESLint via `eslint.config.mjs` (next config). Lint: `npx eslint .`.

## Architecture

### Transport (the core abstraction)
`host/transport/` and `web/shared/transport/` are **mirror implementations** of the same protocol. When you change the wire format, message framing, or codec, change BOTH sides.
- `ProtocolManager.js` picks/negotiates a protocol; `WsProtocol.js` (Socket.IO) and `WebRtcProtocol.js` (node-datachannel on host, browser RTCPeerConnection on web) are the two transports.
- `codec.js` encodes/decodes messages; `registry.js` maps message types to handlers.
- Terminal + file explorer default to WS; remote desktop uses WebRTC data channels for low latency.

### Host features (`host/features/`)
Each feature owns a `*Socket.js` entry that registers handlers on the shared server:
- `terminal/` — PTY via a persistent **daemon** (`ptyDaemon.js` + `ptyDaemonClient.js` over a unix socket) so sessions survive host restarts. `handlers/` has keyboard/resize/etc. `pushManager.js` sends push notifications on events.
- `remote/` — screen capture → encode → WebRTC. `TileManager.js`/`ResourceManager.js` do dirty-tile diffing; `adapters/` are per-OS capture backends. Tunables live in `REMOTE_CONFIG.js`.
- `fileExplorer/` — browse/upload/download. `pathGuard.js` is the path-jail (security boundary — do not bypass).

### Host CLI (`host/cli/`)
`index.js` dispatches by argv into `modes/` (tui, ui, tray, auto, headless, background). `core/` is lifecycle + local API; `session/key.js` handles the QR one-time-key; `tunnel/` manages the Cloudflare tunnel lifecycle. Headless commands (`key`, `devices`, …) drive an already-running server via its local API rather than spawning a TUI.

### Web (`web/`)
- `app/` — Next App Router. `app/api/` is the signaling/session/auth/webrtc backend (runs on the Worker, backed by D1). `app/workspace/` is the main authenticated UI.
- `web/features/<domain>/` — feature-sliced (components/hooks/lib/constants). Mirrors host features: `terminal`, `remote`, `fileExplorer`, `git`, `codespace`, `webdav`, plus web-only `admin`, `auth`, `connections`, `session`, `landing`, `workspace`.
- `web/shared/` — cross-feature `stores/` (Zustand), `transport/`, `i18n/`, `theme/`, `components/ui/`.
- D1 schema evolves via `web/migrations/NNN_*.sql`. Secrets are Worker secrets (see `wrangler.toml` header comment), NOT committed — synced from `web/.dev.vars`.

### Agent CLIs spawned by the host (`host/features/ai/`, `host/features/terminal/`)
- **Env leak:** a host started from inside a Claude session inherits its markers (`CLAUDE_CODE_CHILD_SESSION`, …) and every CLI below it then runs with transcript saving OFF. `host/lib/agentEnv.js` (`INHERITED_AGENT_ENV`) strips them at every entry point, daemon and shell env — keep new spawn paths going through it.
- **Claude UI** runs `claude -p … --input-format=stream-json` with `CLAUDE_CODE_ENTRYPOINT=9remote` so the TUI's `/resume` lists it (`sdk-*` entrypoints are hidden there).
- **Code Mode** in the UI needs `--settings '{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"1"}}'` AND entrypoint `sdk-cli` (headless refuses otherwise), so those chats are not in `/resume`. A conversation keeps the mode it was born in (`{"type":"repl-mode"}` first line); `claudeSessionFile.js` reads it on resume.
- **One process per conversation.** Claude resumes a conversation that is live elsewhere as a copy; two writers on one transcript can leave a stale `last-prompt` leaf (9Remote's UI follows the last one). CLI↔UI switch waits for the old holder (`~/.claude/sessions/<pid>.json`) to exit — `sessionMode.js`.
- Transcripts: `~/.claude/projects/<enc-cwd>/<uuid>.jsonl`; `cost-state.totalCostUSD`, `custom-title`/`ai-title` are read from the tail (`agentHistory.js`).
- Import cycle to avoid: `claudeTranscript.js` imports the adapter, so the adapter must only use the leaf `claudeSessionFile.js`, never `claudeRewind.js`/`claudeTranscript.js`.
- **Chat fork** (`ai:fork` → `claudeRewind.forkConversation`): copies the live branch's records into a new `<uuid>.jsonl` beside the original with `sessionId` rewritten — what `--fork-session` does, without spending a turn. The original is never touched.

### Gotchas (non-obvious, learned the hard way)
- **Plain-http LAN origin** (`http://<lan-ip>:2200`, Next dev) has no `crypto.subtle`: other hosts (tunnel/WebRTC with key pinning, fp2, sealed tails) don't work there; only the host on the same machine connects (LAN direct). Fix by https, Cloudflare, `localhost`, or Chrome's `unsafely-treat-insecure-origin-as-secure` (tested: it does not block http/ws to :2208). Never loosen `tailSeal.js`/`deviceTrust.js`.
- **Phones reach the host through the tunnel** (`mode: "remote"`) even on the LAN. Host log "edge probe failing but cloudflared holds 1 connection — not restarting" means every client sits on "Reconnecting" until the tunnel restarts.
- **Web version** is `web/shared/constants/webVersion.json`, written by `scripts/syncVersion.js` and imported by the UI (a dev server shows a bump without restarting). `NEXT_PUBLIC_SERVER_VERSION` is gone. `hostReady()` waits on `/api/health` only when the page is served by the host (:2208/Tauri).
- **Terminal foreground (session icons):** Linux reads `/proc` (`fgProbe.js`, polled) — a session's shell is the process with `NINE_REMOTE_SESSION_ID` that leads a session on a tty and whose parent is not tmux/screen (don't use the parent's env: a daemon started from a 9Remote terminal carries one). tmux/byobu inner commands come from `tmux list-clients`. Windows ConPTY reports no foreground process: the prompt's OSC 7 means the agent/psmux exited (`statusManager.onShellPrompt`); psmux is marked from its launch line.
- **SwiftKey on Android** ignores `autocapitalize="off"` and shifts whenever the text before the caret is empty; zero-width and no-break spaces count as empty. xterm's textarea keeps two `\x01` (`CAPS_SENTINEL_FILL`) before the caret. Chrome Android ignores `preventDefault` on IME `deleteContentBackward`. Never filter a lone `\x01` from terminal input — it is a real Ctrl+A.
- **Replay reports:** xterm answers DA/CPR queries in replayed history after the join flag drops; reports are dropped for `REPLAY_REPORT_QUIET_MS` after a join, else "1;2c" lands on the shell line.
- **Touch/pointer events:** touch fires `pointerleave` after `pointerup`; `click` can arrive after a 0 ms timer. Keep a swipe mark until the next press, and act on `click` (not `pointerup`) when the action opens a popup — or that same click closes it (scrim).
- **Host state files** (`~/.9remote/state/`): `commandLog.json` (per-terminal typed commands for the phone's history key), `quickKeys.json` (custom keys; merged by id, newest `updatedAt` wins, deletions kept as tombstones). "Account-wide" keys are written to every reachable host — the fork has no account storage of its own.
- **This fork's web** ships as a static export to Cloudflare Pages (`npm run web:pages`); the API (D1/Worker, sign-in, signaling) is still upstream's, so new server-side endpoints can't be added there.
- **`insertKeys.mjs`** adds flat keys right after the anchor line; it can't create a namespace — put new keys in an existing one.

## Conventions (from `.cursor/rules/`)

- **JavaScript only, no TypeScript.** ES modules (`"type": "module"`).
- **camelCase** for functions, variables, files, folders, and DB columns.
- **No hardcoded values** — centralize constants in `constants.js`/`config.js` per module (e.g. `host/lib/constants.js`, feature-level `constants.js`, `REMOTE_CONFIG.js`).
- Domain-Driven / feature-sliced structure; reuse existing code before adding new.
- Comments only for non-obvious code, in **English**, one line max.
- Strings: double quotes normally; backticks only for interpolation/multiline.
- Early return over nested `if`. No error-swallowing try/catch. Validate input at trust boundaries (API handler, socket handler) only.

### i18n (strict process)
Locale files under `web/shared/i18n/locales/` and `host/ui/src/i18n/locales/`. Full locale set: `ar de en es fa fr he hi id it ja ko ms nl pl pt ru sv th tr uk vi zh`.
Never hand-edit individual locale files. To add keys: build a JSON `{anchor, translations:{<locale>:{key:val}}}` and run `node web/shared/i18n/insertKeys.mjs <data.json>` (idempotent). Only translate all locales when explicitly requested; otherwise `en` fallback.

## Security-sensitive areas

`.docs/security/` tracks a known-issues audit. Treat these as hardening boundaries when touching them: `fileExplorer/pathGuard.js` (path jail), device approval in `transport/server.js`, CORS/auth middleware, the QR/one-time-key flow, and the auto-update path in `cli/utils/updateChecker.js`. Don't weaken an existing check; don't introduce secrets into `wrangler.toml` (secrets go through `secrets:sync`).
