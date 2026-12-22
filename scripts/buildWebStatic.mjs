#!/usr/bin/env node
/**
 * Build web app as static HTML/CSS/JS export for embedding into host.
 * Builds in a mirror of web/ without app/api (Cloudflare worker routes can't be statically
 * exported), so the real tree is never touched. The mirror keeps its .next cache between runs.
 *
 * Default: web deps come from the npm workspace install, mirror is web/.staticBuild.
 * External deps (--deps <dir>): web deps are installed in <dir> (versions pinned to the
 * root package-lock.json) and the mirror is <dir>/mirror, so Node finds them by walking up —
 * no links into the repo (Windows may refuse junctions: "untrusted mount point").
 *
 * Usage: node scripts/buildWebStatic.mjs [--deps <dir>]
 */

import { execFileSync, execSync } from "child_process";
import fs from "fs";
import path from "path";
import { constants as zlib, gzipSync } from "zlib";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");
const DEFAULT_MIRROR_DIR = path.join(WEB_DIR, ".staticBuild");
const OUT_DIR = path.join(WEB_DIR, "out");

// Top-level entries of web/ the mirror must not carry (build output, caches, secrets, other targets).
const SKIP_TOP = new Set([
  "node_modules", ".next", "out", ".open-next", ".wrangler", ".staticBuild",
  "test", "migrations", "durable-objects",
]);
const SKIP_TOP_PREFIX = [".dev.vars", ".secrets-hash", ".env.development", "wrangler"];
const GZIP_EXT = new Set([".js", ".css", ".html", ".txt", ".json", ".svg"]);
const GZIP_MIN_BYTES = 1024;
const SKIP_REL = new Set([path.join("app", "api")]);

function shouldCopy(src) {
  const rel = path.relative(WEB_DIR, src);
  if (!rel) return true;
  if (SKIP_REL.has(rel)) return false;
  if (rel.includes(path.sep)) return true;
  return !SKIP_TOP.has(rel) && !SKIP_TOP_PREFIX.some((p) => rel.startsWith(p));
}

/**
 * Install web deps into depsDir with the versions the root lockfile pins.
 * --legacy-peer-deps: wrangler's optional peer @cloudflare/workers-types conflicts exactly as it
 * does in the root lockfile; it is types only and plays no part in the static build.
 */
function installExternalDeps(depsDir) {
  if (fs.existsSync(path.join(depsDir, "node_modules", "next"))) return;
  const webPkg = JSON.parse(fs.readFileSync(path.join(WEB_DIR, "package.json"), "utf-8"));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf-8")).packages;
  const pin = (deps = {}) => Object.fromEntries(Object.keys(deps).map((name) => {
    const entry = lock[`web/node_modules/${name}`] || lock[`node_modules/${name}`];
    return [name, entry?.version || deps[name]];
  }));
  const pkg = {
    name: "9remote-web-build-deps",
    private: true,
    description: `Dependencies for building ${WEB_DIR} as a static export (scripts/buildWebStatic.mjs --deps).`,
    dependencies: pin(webPkg.dependencies),
    devDependencies: pin(webPkg.devDependencies),
  };
  fs.mkdirSync(depsDir, { recursive: true });
  fs.writeFileSync(path.join(depsDir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`📦 Installing web deps into ${depsDir}...`);
  execSync(`npm install --legacy-peer-deps --no-audit --no-fund --cache "${path.join(depsDir, "npm-cache")}"`, { cwd: depsDir, stdio: "inherit" });
}

// A .gz beside each text file for the LAN port (host/lib/webStatic.js). Browsers offer brotli
// only on https, so gzip is the encoding a plain-http LAN page can use.
function gzipTextFiles(dir) {
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !GZIP_EXT.has(path.extname(entry.name))) continue;
    const file = path.join(entry.parentPath || entry.path, entry.name);
    const body = fs.readFileSync(file);
    if (body.length < GZIP_MIN_BYTES) continue;
    fs.writeFileSync(`${file}.gz`, gzipSync(body, { level: zlib.Z_BEST_COMPRESSION }));
  }
}

export function buildWebStatic({ depsDir } = {}) {
  const external = Boolean(depsDir);
  const mirrorDir = external ? path.join(depsDir, "mirror") : DEFAULT_MIRROR_DIR;
  if (external) installExternalDeps(depsDir);
  console.log(`🌐 Building web static bundle${external ? ` (deps: ${depsDir})` : ""}...`);

  // Drop everything but the cache so files deleted from web/ don't linger in the mirror
  fs.mkdirSync(mirrorDir, { recursive: true });
  for (const name of fs.readdirSync(mirrorDir)) {
    if (name === ".next") continue;
    fs.rmSync(path.join(mirrorDir, name), { recursive: true, force: true });
  }
  // Per entry: cpSync refuses to copy web/ into its own subdirectory
  for (const name of fs.readdirSync(WEB_DIR)) {
    const src = path.join(WEB_DIR, name);
    if (!shouldCopy(src)) continue;
    fs.cpSync(src, path.join(mirrorDir, name), { recursive: true, preserveTimestamps: true, filter: shouldCopy });
  }

  // Tailwind v4 scans everything not gitignored, and only honors .gitignore inside a git repo;
  // without both, it reads the .next build output as source and emits stray classes
  fs.writeFileSync(path.join(mirrorDir, ".gitignore"), ".next/\nout/\n");
  if (!fs.existsSync(path.join(mirrorDir, ".git"))) execSync("git init -q", { cwd: mirrorDir });

  // Static path skips web's prebuild hook, keep node_modules iOS 15-safe before the mirror build.
  // The patch resolves node_modules two levels above its own folder: web/scripts -> repo root,
  // mirror/scripts -> depsDir. A dep version it does not match only affects iOS 15 Safari, so the
  // external build warns instead of failing.
  if (external) {
    try {
      execFileSync(process.execPath, [path.join(mirrorDir, "scripts", "patchIos15Regex.mjs")], { cwd: mirrorDir, stdio: "inherit" });
    } catch {
      console.warn("⚠️  iOS 15 regex patch did not apply; continuing (only iOS 15 Safari is affected).");
    }
  } else {
    execSync("node scripts/patchIos15Regex.mjs", { cwd: WEB_DIR, stdio: "inherit" });
  }

  const env = { ...process.env, STATIC_EXPORT: "1", NODE_ENV: "production" };
  if (external) {
    // npx would look for `next` beside the mirror's package.json only; run the deps' own bin.
    execFileSync(process.execPath, [path.join(depsDir, "node_modules", "next", "dist", "bin", "next"), "build", "--webpack"], { cwd: mirrorDir, stdio: "inherit", env });
  } else {
    execSync("npx next build --webpack", { cwd: mirrorDir, stdio: "inherit", env });
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.cpSync(path.join(mirrorDir, "out"), OUT_DIR, { recursive: true });
  gzipTextFiles(OUT_DIR);
  console.log(`✅ Web static export complete: ${OUT_DIR}`);
  return OUT_DIR;
}

// Allow direct execution: node scripts/buildWebStatic.mjs [--deps <dir>]
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirect) {
  const depsFlag = process.argv.indexOf("--deps");
  const depsDir = depsFlag !== -1 ? process.argv[depsFlag + 1] : undefined;
  if (depsFlag !== -1 && !depsDir) throw new Error("--deps needs a directory");
  buildWebStatic({ depsDir: depsDir && path.resolve(depsDir) });
}
