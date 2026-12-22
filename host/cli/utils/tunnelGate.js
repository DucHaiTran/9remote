// Cloudflare refuses new quick tunnels for a while (429 / error 1015) after too many were made.
// Every spawn path shares this gate, and it is kept on disk so a restart does not ask again too early.
import path from "path";
import { readFileSync } from "fs";
import { PATHS } from "../../lib/constants.js";
import { writeJsonAtomic } from "../../lib/atomicFile.js";
import { TUNNEL_LIMIT } from "../config.js";
import { createLogger } from "../../lib/logger.js";

const logger = createLogger("tunnel");

export const TUNNEL_RATE_LIMITED = "TUNNEL_RATE_LIMITED";
const GATE_FILE = path.join(PATHS.STATE, TUNNEL_LIMIT.stateFile);

let gate = null;
let retrySeq = 0;
let waiting = 0;

function load() {
  if (gate) return gate;
  let saved = {};
  try { saved = JSON.parse(readFileSync(GATE_FILE, "utf8")); } catch {}
  gate = { strikes: Number(saved?.strikes) || 0, until: Number(saved?.until) || 0 };
  return gate;
}

function save(next) {
  gate = next;
  // Memory still holds the gate if the disk refuses; a working tunnel must not fail over it.
  try { writeJsonAtomic(GATE_FILE, gate, { spaces: 0 }); }
  catch (err) { logger.warn(`could not save the tunnel gate: ${err.message}`); }
}

/** 10 min, 20 min, then somewhere in 30–60 min; jitter keeps hosts from retrying in step. */
export function rateLimitDelay(strikes, random = Math.random) {
  const base = TUNNEL_LIMIT.stepsMs[strikes - 1];
  if (base) return Math.round(base * (1 + random() * TUNNEL_LIMIT.jitter));
  return Math.round(TUNNEL_LIMIT.longMinMs + random() * (TUNNEL_LIMIT.longMaxMs - TUNNEL_LIMIT.longMinMs));
}

/** When the next tunnel may be requested, or 0 when it may be requested now. */
export function rateLimitedUntil(now = Date.now()) {
  const { until } = load();
  // A clock that jumped back must not hold the tunnel for longer than the longest wait.
  return until > now && until - now <= TUNNEL_LIMIT.longMaxMs ? until : 0;
}

export function noteRateLimited(now = Date.now()) {
  const strikes = load().strikes + 1;
  save({ strikes, until: now + rateLimitDelay(strikes) });
  return gate.until;
}

export function noteTunnelCreated() {
  if (load().strikes || gate.until) save({ strikes: 0, until: 0 });
}

export function rateLimitError(retryAt) {
  return Object.assign(new Error("Cloudflare is rate-limiting new quick tunnels (429/1015)"), { code: TUNNEL_RATE_LIMITED, retryAt });
}

/** Waits by the wall clock (timers stand still while the machine sleeps); ends early on cancel or retry-now. */
export async function waitForRetry(retryAt, ctx = {}) {
  const seq = retrySeq;
  waiting++;
  try {
    while (!ctx.cancelled && seq === retrySeq && Date.now() < retryAt) {
      await new Promise((r) => setTimeout(r, Math.min(TUNNEL_LIMIT.waitTickMs, Math.max(1, retryAt - Date.now()))));
    }
  } finally {
    waiting--;
  }
}

/** The user asked: open the gate once. Returns false when nothing was waiting, so the caller must start a tunnel. */
export function retryTunnelNow() {
  if (load().until) save({ strikes: gate.strikes, until: 0 });
  retrySeq++;
  return waiting > 0;
}
