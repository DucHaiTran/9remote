// The phone's custom command keys, stored on the host. Keys scoped wider than one host
// ("all" hosts, or every host of one OS) are written to every host by the client and
// merged here by id — the newest edit wins, and a deletion is kept as a tombstone so
// an older copy from another host can't bring the key back.
import fs from "fs";
import path from "path";
import { PATHS } from "../../lib/constants.js";
import { writeJsonAtomic } from "../../lib/atomicFile.js";
import { QUICK_KEYS } from "./constants.js";

const FILE = path.join(PATHS.STATE, "quickKeys.json");
const SCOPES = new Set(["all", "os", "host", "workspace"]);
const OSES = new Set(["linux", "win32", "darwin"]);

function read() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8"))?.keys || []; } catch { return []; }
}

const str = (v, max) => (typeof v === "string" && v.length <= max ? v : null);

// Trust boundary: a key arrives from a client and is only ever typed into a terminal
// that same client could type into anyway, but its shape is still checked.
function sanitize(k) {
  if (!k || typeof k !== "object") return null;
  const id = str(k.id, 64);
  const updatedAt = Number.isFinite(k.updatedAt) ? k.updatedAt : null;
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !updatedAt) return null;
  if (k.deleted === true) return { id, deleted: true, updatedAt };
  // A keyboard setting that follows the account (e.g. the number pad's auto-Enter).
  if (k.type === "pref") {
    const name = str(k.name, QUICK_KEYS.KEY_ID_MAX);
    if (!name || !/^[A-Za-z0-9]+$/.test(name) || typeof k.value !== "boolean" || !SCOPES.has(k.scope)) return null;
    return { id, type: "pref", name, value: k.value, scope: k.scope, updatedAt };
  }
  const label = str(k.label, QUICK_KEYS.LABEL_MAX);
  if (!label || !SCOPES.has(k.scope)) return null;
  const order = Number.isFinite(k.order) ? k.order : updatedAt;
  let out;
  if (k.type === "key") {
    // A built-in grid key (Esc, ^C, F5…): the client looks the id up in its own key pool.
    const keyId = str(k.keyId, QUICK_KEYS.KEY_ID_MAX);
    if (!keyId || !/^[A-Za-z0-9]+$/.test(keyId)) return null;
    out = { id, type: "key", keyId, label, scope: k.scope, order, updatedAt };
  } else {
    const command = str(k.command, QUICK_KEYS.COMMAND_MAX);
    if (!command) return null;
    out = { id, label, command, enter: k.enter !== false, scope: k.scope, order, updatedAt };
  }
  if (k.scope === "os") {
    if (!OSES.has(k.os)) return null;
    out.os = k.os;
  }
  if (k.scope === "workspace") {
    const workspacePath = str(k.workspacePath, 4096);
    if (!workspacePath) return null;
    out.workspacePath = workspacePath;
  }
  return out;
}

export function getQuickKeys() {
  return read();
}

/** Merges incoming keys (newest updatedAt per id wins) and returns the stored list. */
export function putQuickKeys(incoming) {
  if (!Array.isArray(incoming) || incoming.length > QUICK_KEYS.MAX_KEYS) return null;
  const byId = new Map(read().map((k) => [k.id, k]));
  for (const raw of incoming) {
    const k = sanitize(raw);
    if (!k) continue;
    const cur = byId.get(k.id);
    if (!cur || k.updatedAt > cur.updatedAt) byId.set(k.id, k);
  }
  const keys = [...byId.values()].slice(-QUICK_KEYS.MAX_KEYS);
  writeJsonAtomic(FILE, { keys });
  return keys;
}
