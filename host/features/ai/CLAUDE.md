# Agent CLIs spawned by the host

Applies to `host/features/ai/` and the agent paths in `host/features/terminal/`.

- **Env leak:** a host started from inside a Claude session inherits its markers (`CLAUDE_CODE_CHILD_SESSION`, …) and every CLI below it then runs with transcript saving OFF. `host/lib/agentEnv.js` (`INHERITED_AGENT_ENV`) strips them at every entry point, daemon and shell env — keep new spawn paths going through it.
- **Claude UI** runs `claude -p … --input-format=stream-json` with `CLAUDE_CODE_ENTRYPOINT=9remote` so the TUI's `/resume` lists it (`sdk-*` entrypoints are hidden there).
- **Code Mode** in the UI needs `--settings '{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"1"}}'` AND entrypoint `sdk-cli` (headless refuses otherwise), so those chats are not in `/resume`. A conversation keeps the mode it was born in (`{"type":"repl-mode"}` first line); `claudeSessionFile.js` reads it on resume.
- **One process per conversation.** Claude resumes a conversation that is live elsewhere as a copy; two writers on one transcript can leave a stale `last-prompt` leaf (9Remote's UI follows the last one). CLI↔UI switch waits for the old holder (`~/.claude/sessions/<pid>.json`) to exit — `sessionMode.js`.
- Transcripts: `~/.claude/projects/<enc-cwd>/<uuid>.jsonl`; `cost-state.totalCostUSD`, `custom-title`/`ai-title` are read from the tail (`agentHistory.js`).
- Import cycle to avoid: `claudeTranscript.js` imports the adapter, so the adapter must only use the leaf `claudeSessionFile.js`, never `claudeRewind.js`/`claudeTranscript.js`.
