import webVersion from "./webVersion.json";

// This web build's version. Written by scripts/syncVersion.js and imported (not baked
// into an env var), so a running dev server shows a bump at once.
export const WEB_VERSION = webVersion.version;
