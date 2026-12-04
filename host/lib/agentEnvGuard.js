// Side-effect import, first thing in each entry point: drop an enclosing agent session's
// markers before anything spawns, so the tray, server, daemon and tunnel all start clean.
import { stripInheritedAgentEnv } from "./agentEnv.js";

stripInheritedAgentEnv(process.env);
