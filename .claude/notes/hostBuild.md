# Building and applying host changes

Read before building, installing or restarting a host.

## Static web for the host (`localhost:2208/workspace`)
The host serves `/workspace` and `/login` only from a prebuilt static export (`host/dist/web` in the npm package, `web/out` in a source checkout; looked up once at server start). A source checkout has none until it is built, so `/workspace` answers `{"error":"Not found"}` while the rest of 2208 (API, Socket.IO, tunnel) works.
```bash
node scripts/buildWebStatic.mjs                 # web deps from the npm workspace install (npm install --workspace=web)
node scripts/buildWebStatic.mjs --deps <dir>    # web deps installed in <dir>, built in <dir>/mirror
```
Then restart the server. Rebuild after every change in `web/`.

The host also serves the same export, files only, on port **2200** for the LAN/Tailscale (`host/lib/webStatic.js`; `NREMOTE_WEB_PORT` moves it, `0` turns it off). No API or socket lives there. Next dev uses **2201**. To run that port without the host: `node host/webStaticServer.js --root web/out`.
- `--deps <dir>` keeps the ~2 GB of web deps (+ npm cache + `.next` cache) out of the repo, e.g. on another drive (`--deps E:\03.Deps\9remote-web-build`). First run installs them, versions pinned to the root `package-lock.json`.
- **Windows: never link external deps in with junctions/symlinks** (`web/node_modules` → other drive). Windows can refuse to traverse them ("The path cannot be traversed because it contains an untrusted mount point", Node error `UNKNOWN -4094`). `--deps` needs no links: the mirror sits next to `<dir>/node_modules`.
- Windows: `npm run web:dev` / `predev` use `;` and `pkill` (POSIX only); run `npx next dev -H :: -p 2201` from `web/` instead.

## Applying host code changes (no hot reload)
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
