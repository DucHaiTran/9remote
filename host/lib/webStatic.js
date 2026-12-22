// The built web app as plain files: how a URL maps to the static export, and a files-only
// server for it on its own port. No API, no sockets, no proxying — LAN/Tailscale browsers load
// the page here and then talk to the host through the same gates as any other page.
import { createServer } from "http";
import { createHash } from "crypto";
import { existsSync, statSync } from "fs";
import { readFile } from "fs/promises";
import { extname, join, sep } from "path";

export const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/x-component; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};
const DEFAULT_MIME = "application/octet-stream";

const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
const CACHE_REVALIDATE = "no-cache";
const ENTRY_PATH = "/workspace";
const MANIFEST_PATH = "/manifest.json";
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

// Literal dot-dot segments escape the root via join(); browsers normalize them away.
export function hasDotDot(pathname) {
  return pathname.split(/[\\/]/).includes("..");
}

/** Hashed build assets never change under the same name; everything else must revalidate. */
export function cacheControlFor(filePath) {
  return filePath.includes(`${sep}_next${sep}static${sep}`) ? CACHE_IMMUTABLE : CACHE_REVALIDATE;
}

// Chunks of dynamic routes live in "[sessionId]" folders, which browsers request as %5B…%5D.
function decodePath(pathname) {
  try { return decodeURIComponent(pathname); } catch { return null; }
}

const fileOrNull = (p) => (statSync(p, { throwIfNoEntry: false })?.isFile() ? p : null);

/** True when root holds a web export (not the old host UI, which shares the fallback chain). */
export function hasWebExport(root) {
  return existsSync(join(root, "workspace.html")) || existsSync(join(root, "workspace", "index.html"));
}

/** The exported file that answers this path, or null. scripts/deployPages.mjs mirrors these rules. */
export function resolveWebFile(root, pathname, { isRsc = false } = {}) {
  const rel = decodePath(pathname)?.replace(/^\/+/, "");
  if (rel == null || hasDotDot(rel) || rel.includes("\0")) return null;
  const direct = join(root, rel);
  const exact = fileOrNull(direct) || fileOrNull(join(direct, "index.html")) || (rel && fileOrNull(`${direct}.html`));
  if (exact) return exact;

  // RSC payload for a path with no prerendered .txt (dynamic terminal ids): the closest
  // prerendered flight payload, never HTML — HTML makes the client router hard-reload the page.
  if (isRsc || rel.endsWith(".txt")) {
    const flight = (rel.startsWith("workspace/terminal/") && fileOrNull(join(root, "workspace", "terminal", "default.txt")))
      || fileOrNull(join(root, "workspace.txt"));
    if (flight) return flight;
  }
  for (const page of ["workspace", "login"]) {
    if (rel !== page && !rel.startsWith(`${page}/`)) continue;
    return fileOrNull(join(root, `${page}.html`)) || fileOrNull(join(root, page, "index.html"));
  }
  return null;
}

const acceptsGzip = (req) => /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(req.headers["accept-encoding"] || "");

// This port is its own install on a phone ("WL"); the export is built as the plain web one ("W").
export function lanManifest(body) {
  const manifest = JSON.parse(body);
  const lanName = (name) => String(name || "").replace(/ W$/, " WL");
  return Buffer.from(JSON.stringify({
    ...manifest,
    name: lanName(manifest.name),
    short_name: lanName(manifest.short_name),
    icons: (manifest.icons || []).map((icon) => ({ ...icon, src: icon.src.replace(/-w\.png$/, "-wl.png") })),
  }));
}

function reply(res, status, headers, body, isHead) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers, "Content-Length": body.length });
  res.end(isHead ? undefined : body);
}

function notFound(res, isHead) {
  reply(res, 404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, Buffer.from("Not found"), isHead);
}

export function createWebStaticHandler(root) {
  return async (req, res) => {
    const isHead = req.method === "HEAD";
    if (req.method !== "GET" && !isHead) {
      reply(res, 405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" }, Buffer.from("Method not allowed"), false);
      return;
    }
    const pathname = req.url.split("?")[0];
    if (pathname === "/" || pathname === "/ui") {
      reply(res, 302, { Location: ENTRY_PATH, "Cache-Control": "no-store" }, Buffer.alloc(0), isHead);
      return;
    }
    const isRsc = req.headers.rsc === "1";
    const filePath = pathname.startsWith("/api/") ? null : resolveWebFile(root, pathname, { isRsc });
    if (!filePath) { notFound(res, isHead); return; }

    const cacheControl = cacheControlFor(filePath);
    const isManifest = pathname === MANIFEST_PATH;
    // Written next to each text file by scripts/buildWebStatic.mjs.
    const gzPath = isManifest ? null : fileOrNull(`${filePath}.gz`);
    const gzip = Boolean(gzPath) && acceptsGzip(req);
    try {
      const raw = await readFile(gzip ? gzPath : filePath);
      const body = isManifest ? lanManifest(raw) : raw;
      const headers = {
        "Content-Type": MIME_TYPES[extname(filePath)] || DEFAULT_MIME,
        "Cache-Control": cacheControl,
        ...(gzPath ? { Vary: "Accept-Encoding" } : {}),
        ...(gzip ? { "Content-Encoding": "gzip" } : {}),
      };
      if (cacheControl === CACHE_REVALIDATE) {
        // Content hash, not mtime: npm stamps every packed file with the same date.
        headers.ETag = `"${createHash("sha1").update(body).digest("base64url")}"`;
        if (req.headers["if-none-match"] === headers.ETag) {
          res.writeHead(304, { ...SECURITY_HEADERS, ...headers });
          res.end();
          return;
        }
      }
      reply(res, 200, headers, body, isHead);
    } catch (err) {
      // A rebuild can remove the file between the lookup and the read.
      if (err?.code === "ENOENT") { notFound(res, isHead); return; }
      reply(res, 500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, Buffer.from("Read failed"), isHead);
    }
  };
}

/** Listen on every interface. Rejects when the port is taken or root holds no web export. */
export function startWebStaticServer({ root, port }) {
  if (!hasWebExport(root)) return Promise.reject(new Error(`no web export in ${root}`));
  const server = createServer(createWebStaticHandler(root));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}
