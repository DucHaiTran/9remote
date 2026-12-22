// Worker thread entry: reads and parses Claude transcripts so the agent's event loop never does.
import { parentPort } from "node:worker_threads";
import { runTranscriptJob } from "./transcriptJobs.js";

parentPort.on("message", ({ name, args }) => {
  try {
    parentPort.postMessage({ ok: true, value: runTranscriptJob(name, args) ?? null });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err.message });
  }
});
