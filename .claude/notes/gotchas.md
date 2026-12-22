# Dev notes — gotchas

Non-obvious things learned the hard way. Not loaded automatically: read the relevant part when working in that area.

## Claude UI
- **Chat fork** (`ai:fork` → `claudeRewind.forkConversation`): copies the live branch's records into a new `<uuid>.jsonl` beside the original with `sessionId` rewritten — what `--fork-session` does, without spending a turn. The original is never touched.

## Web, terminal, host
- **Plain-http LAN origin** (`http://<lan-ip>:2200`, the static web port) has no `crypto.subtle`: other hosts (tunnel/WebRTC with key pinning, fp2, sealed tails) don't work there; only the host on the same machine connects (LAN direct). Fix by https, Cloudflare, `localhost`, or Chrome's `unsafely-treat-insecure-origin-as-secure` (tested: it does not block http/ws to :2208). Never loosen `tailSeal.js`/`deviceTrust.js`.
- **Phones reach the host through the tunnel** (`mode: "remote"`) even on the LAN. Host log "edge probe failing but cloudflared holds 1 connection — not restarting" means every client sits on "Reconnecting" until the tunnel restarts.
- **Web version** is `web/shared/constants/webVersion.json`, written by `scripts/syncVersion.js` and imported by the UI (a dev server shows a bump without restarting). `NEXT_PUBLIC_SERVER_VERSION` is gone. `hostReady()` waits on `/api/health` only when the page is served by the host (:2208/Tauri).
- **Terminal foreground (session icons):** Linux reads `/proc` (`fgProbe.js`, polled) — a session's shell is the process with `NINE_REMOTE_SESSION_ID` that leads a session on a tty and whose parent is not tmux/screen (don't use the parent's env: a daemon started from a 9Remote terminal carries one). tmux/byobu inner commands come from `tmux list-clients`. Windows ConPTY reports no foreground process: the prompt's OSC 7 means the agent/psmux exited (`statusManager.onShellPrompt`); psmux is marked from its launch line.
- **SwiftKey on Android** ignores `autocapitalize="off"` and shifts whenever the text before the caret is empty; zero-width and no-break spaces count as empty. xterm's textarea keeps two `\x01` (`CAPS_SENTINEL_FILL`) before the caret. Chrome Android ignores `preventDefault` on IME `deleteContentBackward`. Never filter a lone `\x01` from terminal input — it is a real Ctrl+A.
- **Replay reports:** xterm answers DA/CPR queries in replayed history after the join flag drops; reports are dropped for `REPLAY_REPORT_QUIET_MS` after a join, else "1;2c" lands on the shell line.
- **Touch/pointer events:** touch fires `pointerleave` after `pointerup`; `click` can arrive after a 0 ms timer. Keep a swipe mark until the next press, and act on `click` (not `pointerup`) when the action opens a popup — or that same click closes it (scrim).
- **Host state files** (`~/.9remote/state/`): `commandLog.json` (per-terminal typed commands for the phone's history key), `quickKeys.json` (custom keys; merged by id, newest `updatedAt` wins, deletions kept as tombstones). "Account-wide" keys are written to every reachable host — the fork has no account storage of its own.
- **This fork's web** ships as a static export to Cloudflare Pages (`npm run web:pages`); the API (D1/Worker, sign-in, signaling) is still upstream's, so new server-side endpoints can't be added there.
- **`insertKeys.mjs`** adds flat keys right after the anchor line; it can't create a namespace — put new keys in an existing one.
