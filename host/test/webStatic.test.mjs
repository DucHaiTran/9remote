// The LAN web port hands out files and nothing else. Run: node --test host/test/webStatic.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasWebExport, resolveWebFile, startWebStaticServer } from "../lib/webStatic.js";

const base = mkdtempSync(join(tmpdir(), "webStatic-"));
const root = join(base, "web");
const put = (rel, body) => {
  const file = join(root, rel);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, body);
};
const CHUNK = "_next/static/chunks/a-1.js";
put("workspace.html", "<workspace>");
put("workspace.txt", "flight:workspace");
put("workspace/terminal/default.txt", "flight:terminal");
put("workspace/terminal/default.html", "<default>");
put("login.html", "<login>");
put("sw.js", "sw");
put(CHUNK, "chunk");
put(`${CHUNK}.gz`, gzipSync("chunk"));
put("_next/static/chunks/app/[sessionId]/page.js", "dynamic");
put("manifest.json", JSON.stringify({ name: "9 Remote W", short_name: "9 Remote W", start_url: "/login", icons: [{ src: "/icon-192-w.png", sizes: "192x192" }] }));
writeFileSync(join(base, "secret.txt"), "secret");

const server = await startWebStaticServer({ root, port: 0 });
const port = server.address().port;
after(() => { server.close(); server.closeAllConnections(); rmSync(base, { recursive: true, force: true }); });

// Raw http: fetch() would normalize dot-dot and negotiate gzip by itself.
const get = (path, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = request({ port, path, method, headers }, (res) => {
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
  });
  req.on("error", reject);
  req.end();
});

test("pages and SPA fallbacks", async () => {
  assert.equal((await get("/")).headers.location, "/workspace");
  assert.equal(String((await get("/workspace")).body), "<workspace>");
  assert.equal(String((await get("/workspace/?a=1")).body), "<workspace>");
  assert.equal(String((await get("/workspace/terminal/abc")).body), "<workspace>");
  assert.equal(String((await get("/login?key=x")).body), "<login>");
});

test("a client navigation gets a flight payload, never HTML", async () => {
  for (const r of [await get("/workspace/terminal/abc.txt"), await get("/workspace/terminal/abc", { headers: { rsc: "1" } })]) {
    assert.equal(String(r.body), "flight:terminal");
    assert.match(r.headers["content-type"], /text\/x-component/);
  }
  assert.equal(String((await get("/workspace/files.txt")).body), "flight:workspace");
});

test("no API, no sockets, no writes", async () => {
  for (const path of ["/api/ui/state", "/api/health", "/api/logs", "/socket.io/?EIO=4&transport=polling", "/nope"]) {
    const r = await get(path);
    assert.equal(r.status, 404, path);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(r.headers["access-control-allow-origin"], undefined);
  }
  assert.equal((await get("/workspace", { method: "POST" })).status, 405);
});

test("nothing outside the export is reachable", async () => {
  for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/..%5csecret.txt", "/_next/../../secret.txt", "/%00", "/%zz"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal(resolveWebFile(root, "/workspace/../../secret.txt"), null);
});

test("hashed assets are immutable; everything else revalidates", async () => {
  assert.match((await get(`/${CHUNK}`)).headers["cache-control"], /max-age=31536000, immutable/);
  assert.equal(String((await get("/_next/static/chunks/app/%5BsessionId%5D/page.js")).body), "dynamic");
  assert.equal((await get("/_next/static/chunks/gone.js")).headers["cache-control"], "no-store");
  for (const path of ["/workspace", "/sw.js", "/workspace.txt"]) {
    const r = await get(path);
    assert.equal(r.headers["cache-control"], "no-cache", path);
    const again = await get(path, { headers: { "if-none-match": r.headers.etag } });
    assert.equal(again.status, 304, path);
    assert.equal(again.body.length, 0);
  }
});

test("gzip only for clients that take it", async () => {
  const gz = await get(`/${CHUNK}`, { headers: { "accept-encoding": "gzip, deflate" } });
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.equal(gz.headers.vary, "Accept-Encoding");
  assert.match(gz.headers["content-type"], /javascript/);
  assert.deepEqual(gz.body, gzipSync("chunk"));
  for (const enc of ["", "br", "gzip;q=0, br"]) {
    const plain = await get(`/${CHUNK}`, { headers: { "accept-encoding": enc } });
    assert.equal(plain.headers["content-encoding"], undefined, enc);
    assert.equal(String(plain.body), "chunk");
  }
});

test("the LAN install keeps its own name and icon", async () => {
  const m = JSON.parse((await get("/manifest.json")).body);
  assert.deepEqual([m.name, m.short_name, m.start_url, m.icons[0].src], ["9 Remote WL", "9 Remote WL", "/login", "/icon-192-wl.png"]);
});

test("HEAD has the headers and no body", async () => {
  const r = await get("/workspace", { method: "HEAD" });
  assert.equal(r.headers["content-length"], String("<workspace>".length));
  assert.equal(r.body.length, 0);
});

test("a taken port or a folder without a web export rejects instead of throwing later", async () => {
  await assert.rejects(startWebStaticServer({ root, port }), { code: "EADDRINUSE" });
  assert.equal(hasWebExport(base), false);
  await assert.rejects(startWebStaticServer({ root: base, port: 0 }), /no web export/);
});
