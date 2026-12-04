// A host started from an agent's own shell (Claude Code's Bash tool restarting 9Remote)
// inherits that agent session's identity. Every CLI spawned below it would then claim to be
// a child of that one conversation: shared session id, bridge, messaging socket, entrypoint.
// These are per-session markers, never user config — the CLI re-applies settings.json env itself.
export const INHERITED_AGENT_ENV = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_SESSION_KIND",
  "CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_BRIDGE_SESSION_ID",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_REMOTE",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDE_ENV_FILE",
  "CLAUDE_PROJECT_DIR",
  "AI_AGENT"
];

/** Removes an enclosing agent session's markers from `env` in place; returns it. */
export function stripInheritedAgentEnv(env) {
  for (const key of INHERITED_AGENT_ENV) delete env[key];
  return env;
}
