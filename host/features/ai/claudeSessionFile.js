// Locating a Claude conversation's transcript file by id. A leaf: the adapter needs it,
// and the transcript readers import the adapter, so it must not import them back.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_SESSION_ID_RE, CLAUDE_CODE_MODE } from "./constants.js";

// Overridable so a test can point at its own projects tree: the real one is the user's
// whole chat history, and a lookup scans every project directory for the id.
const projectsDir = () => process.env.NREMOTE_CLAUDE_PROJECTS_DIR || path.join(os.homedir(), ".claude", "projects");

/**
 * The session's transcript file, found by id rather than by cwd: the CLI records it
 * under the directory it was STARTED in, and the terminal may have cd'd away since.
 *
 * `projectsDir()` is overridable (see above) so a test can point at its own tree; the
 * path confinement the other reader does is not repeated here because this one is only
 * ever handed a uuid already validated by CLAUDE_SESSION_ID_RE, and it never joins a
 * caller-supplied directory into the path.
 */
export function findTranscript(cliSessionId) {
  if (!cliSessionId || !CLAUDE_SESSION_ID_RE.test(cliSessionId)) return null;
  const root = projectsDir();
  let entries;
  try { entries = fs.readdirSync(root); } catch { return null; }
  for (const entry of entries) {
    const candidate = path.join(root, entry, `${cliSessionId}.jsonl`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Whether a conversation already on disk was started in Code Mode (null: no transcript yet).
 * Claude stamps it in the head, and a conversation keeps the mode it was born in.
 */
export function transcriptCodeMode(cliSessionId) {
  const file = findTranscript(cliSessionId);
  if (!file) return null;
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(CLAUDE_CODE_MODE.HEAD_BYTES);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    for (const line of buf.toString("utf8", 0, read).split("\n")) {
      if (!line.includes(CLAUDE_CODE_MODE.MARKER)) continue;
      try { return JSON.parse(line).replMode === true; } catch { continue; }
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}
