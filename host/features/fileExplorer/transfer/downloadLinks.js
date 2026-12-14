// Native HTTP downloads: an admitted socket asks for a link, the browser (or
// Android DownloadManager) fetches it over the tunnel. The browser then owns the
// transfer — written straight to disk, shown in its download manager, resumable
// via Range — instead of the page assembling the whole file in memory.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import archiver from "archiver";
import { isSensitivePath } from "../pathGuard.js";
import { getMimeType, DOWNLOAD_LINK_PREFIX, DOWNLOAD_LINK_TTL_MS, DOWNLOAD_LINK_TOKEN_BYTES, DOWNLOAD_LINK_MAX } from "../constants.js";

const links = new Map(); // token → { filePath, expires }

function sweep() {
  const now = Date.now();
  for (const [token, l] of links) if (l.expires <= now) links.delete(token);
  while (links.size >= DOWNLOAD_LINK_MAX) links.delete(links.keys().next().value);
}

/** Mint a link for one file or folder (folder → .zip). Same path checks as download:start. */
export function createDownloadLink(filePath) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return { success: false, error: "Invalid path" };
  if (isSensitivePath(filePath)) return { success: false, error: "Access denied" };
  let stat;
  try { stat = fs.statSync(filePath); } catch { return { success: false, error: "Not found" }; }
  const isDir = stat.isDirectory();
  if (!isDir && !stat.isFile()) return { success: false, error: "Not a file" };
  sweep();
  const token = crypto.randomBytes(DOWNLOAD_LINK_TOKEN_BYTES).toString("base64url");
  links.set(token, { filePath, expires: Date.now() + DOWNLOAD_LINK_TTL_MS });
  const name = path.basename(filePath) + (isDir ? ".zip" : "");
  return {
    success: true,
    path: `${DOWNLOAD_LINK_PREFIX}${token}/${encodeURIComponent(name)}`,
    name,
    size: isDir ? null : stat.size,
    mime: isDir ? "application/zip" : getMimeType(filePath)
  };
}

function contentDisposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function fail(res, code, msg) {
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(msg);
}

// Single "bytes=a-b" range only; anything else is served whole.
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start, end;
  if (m[1] === "") { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) return "invalid";
  return { start, end };
}

/** GET /api/dl/<token>/<name> — public route; the unguessable token is the auth. */
export function handleDownloadLink(req, res, { pathname }) {
  const token = pathname.slice(DOWNLOAD_LINK_PREFIX.length).split("/")[0];
  const link = links.get(token);
  if (!link || link.expires <= Date.now()) { links.delete(token); return fail(res, 404, "Link expired"); }
  const { filePath } = link;
  // Re-checked at serve time: the path may have changed since the link was made.
  if (isSensitivePath(filePath)) return fail(res, 403, "Access denied");
  let stat;
  try { stat = fs.statSync(filePath); } catch { return fail(res, 404, "Not found"); }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (stat.isDirectory()) {
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": contentDisposition(path.basename(filePath) + ".zip") });
    const archive = archiver("zip", { zlib: { level: 1 } });
    archive.on("error", () => res.destroy());
    res.on("close", () => { if (!res.writableFinished) archive.abort(); });
    archive.pipe(res);
    archive.directory(filePath, path.basename(filePath));
    archive.finalize();
    return;
  }
  if (!stat.isFile()) return fail(res, 404, "Not a file");

  const size = stat.size;
  const range = parseRange(req.headers.range, size);
  if (range === "invalid") {
    res.writeHead(416, { "Content-Range": `bytes */${size}` });
    return res.end();
  }
  const headers = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": contentDisposition(path.basename(filePath)),
    "Accept-Ranges": "bytes",
    "Last-Modified": stat.mtime.toUTCString()
  };
  const { start, end } = range || { start: 0, end: size - 1 };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  headers["Content-Length"] = String(size === 0 ? 0 : end - start + 1);
  res.writeHead(range ? 206 : 200, headers);
  if (size === 0 || req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
