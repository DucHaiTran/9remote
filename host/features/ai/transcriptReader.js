// The agent's door to Claude transcripts: one worker thread, one job at a time, identical asks share an answer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { createLogger } from "../../lib/logger.js";
import { TRANSCRIPT_WORKER } from "./constants.js";

const logger = createLogger("ai");
const here = path.dirname(fileURLToPath(import.meta.url));

// Bundled beside server.cjs in a published build, a plain module in the source tree.
const WORKER_FILE = ["transcriptWorker.cjs", "transcriptWorker.js"].map((f) => path.join(here, f)).find((f) => fs.existsSync(f));

// What a reopened pane waits on goes before what only decorates it.
const PRIORITY = { tail: 0, catchUp: 0, olderPage: 0, fork: 1, promptText: 1, rewindPoints: 1, usage: 2, usageCompare: 3 };

let worker = null;
let running = null;
let idleTimer = null;
const waiting = [];
const inFlight = new Map(); // ask key → promise

function settle(result) {
  const job = running;
  running = null;
  if (!job) return;
  if (result.ok) job.resolve(result.value);
  else job.reject(new Error(result.error));
}

function dropWorker(reason) {
  if (!worker) return;
  worker = null;
  settle({ ok: false, error: reason });
  pump();
}

function startWorker() {
  if (!WORKER_FILE) throw new Error("transcript worker is missing from this build");
  const mine = new Worker(WORKER_FILE, { resourceLimits: { maxOldGenerationSizeMb: TRANSCRIPT_WORKER.HEAP_MB } });
  mine.on("message", (result) => {
    if (worker !== mine) return;
    settle(result);
    pump();
  });
  mine.on("error", (err) => {
    logger.error(`[ai] transcript worker failed: ${err.message}`);
    if (worker === mine) dropWorker(err.message);
  });
  mine.on("exit", (code) => { if (worker === mine) dropWorker(`transcript worker exited (${code})`); });
  return mine;
}

function pump() {
  if (running) return;
  clearTimeout(idleTimer);
  if (!waiting.length) {
    if (!worker) return;
    worker.unref();
    idleTimer = setTimeout(stopTranscriptWorker, TRANSCRIPT_WORKER.IDLE_EXIT_MS);
    idleTimer.unref();
    return;
  }
  let next = 0;
  for (let i = 1; i < waiting.length; i++) if (waiting[i].priority < waiting[next].priority) next = i;
  [running] = waiting.splice(next, 1);
  try {
    worker ??= startWorker();
    worker.ref();
    worker.postMessage({ name: running.name, args: running.args });
  } catch (err) {
    settle({ ok: false, error: err.message });
    pump();
  }
}

/** Ends the worker; the next ask starts a new one. */
export function stopTranscriptWorker() {
  const old = worker;
  worker = null;
  clearTimeout(idleTimer);
  settle({ ok: false, error: "transcript worker stopped" });
  return old?.terminate();
}

function ask(name, args) {
  const key = JSON.stringify([name, args]);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = new Promise((resolve, reject) => {
    waiting.push({ name, args, priority: PRIORITY[name], resolve, reject });
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  pump();
  return promise;
}

export const transcriptReader = Object.fromEntries(Object.keys(PRIORITY).map((name) => [name, (args) => ask(name, args)]));
