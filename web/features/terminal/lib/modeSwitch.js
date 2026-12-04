// Swapping a terminal between the agent CLI running in it and the chat UI, on the same
// conversation. The host owns the switch (it holds the conversation and the resume line),
// so it is offered only on a settled terminal — never mid-turn.

// Engines a terminal can be swapped into the chat UI.
const UI_SWITCHABLE_ENGINES = new Set(["claude", "codex", "opencode", "antigravity", "omp", "pi", "devin", "hermes"]);
// A turn in flight owns the conversation: the host would have to move it out from under
// a running CLI. Only a settled terminal (idle, or a finished turn) may switch.
export const SWITCHABLE_STATES = new Set(["idle", "done"]);

export const isChatEngine = (agentId) => !!agentId && UI_SWITCHABLE_ENGINES.has(agentId.endsWith("-ui") ? agentId.slice(0, -3) : agentId);

/** Ask the session's host to flip it: a chat UI becomes its CLI, a CLI becomes the chat UI. */
export function switchSessionMode(bus, sessionId, agentId, onFail) {
  bus?.emit("setSessionMode", { sessionId, mode: agentId?.endsWith("-ui") ? "terminal" : "ui" }, (res) => {
    if (!res?.success) onFail?.(res?.error);
  });
}
