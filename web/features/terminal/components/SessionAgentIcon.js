"use client";

import { Terminal } from "@/shared/components/ui/Icon";
import { agentIconUrl, AGENT_ICON_CLS } from "../constants/agentCli";
import { AGENT_ICONS } from "../constants/agentLabels";
import { MUX_BADGES } from "../constants/terminalConfig";
import CodeModeBadge from "@/features/ai/components/CodeModeBadge";

// A small letter in the icon's corner while the terminal runs inside byobu/tmux/psmux.
export function MuxBadge({ mux }) {
  const badge = MUX_BADGES[mux];
  if (!badge) return null;
  return (
    <span
      title={mux}
      className="absolute -right-1 -bottom-1 w-[9px] h-[9px] rounded-[2px] text-[7px] font-bold leading-[9px] text-center text-white"
      style={{ background: badge.color }}
    >
      {badge.letter}
    </span>
  );
}

// Which agent a terminal's icon shows. A chat UI keeps its own. Where the host reads the
// terminal's foreground (`fg`), that wins: an agent quit with Ctrl+C turns back into a
// shell, and one started by hand in a plain terminal shows up. Otherwise `fallback`
// (also when fg names only a multiplexer: Windows knows psmux, not what runs in it).
export function iconAgentOf(pinned, fg, fallback) {
  if (pinned?.endsWith?.("-ui")) return pinned;
  return fg && fg.agent !== undefined ? fg.agent : fallback;
}

// A plain shell's avatar: black tile + white prompt glyph, same rounding as the agents' favicons
export function PlainShellGlyph({ size = 14, className = "" }) {
  return (
    <span style={{ width: size, height: size }} className={`flex items-center justify-center rounded-[3px] bg-neutral-800 shrink-0 ${className}`}>
      <Terminal size={size * 0.85} className="text-white" />
    </span>
  );
}

// A terminal row's leading icon: the engine's bundled logo — UI engines get their
// own icon, a hook-reported tool falls back to the label's icon, and a plain shell
// gets the black terminal tile. Shared by the main tree and other hosts' trees.
export default function SessionAgentIcon({ agent = null, tool = null, fg = null, sessionId = null }) {
  // Callers may hand the picked option object; only its id names the engine.
  const agentId = typeof agent === "string" ? agent : (agent?.id || null);
  if (agentId?.endsWith("-ui")) {
    const img = <img src={agentIconUrl(agentId)} alt="" draggable={false} className={`w-3.5 h-3.5 flex-shrink-0 object-contain ${AGENT_ICON_CLS}`} />;
    if (agentId !== "claude-ui" || !sessionId) return img;
    return <span className="relative inline-flex shrink-0">{img}<CodeModeBadge sessionId={sessionId} /></span>;
  }
  const live = iconAgentOf(agentId, fg, tool);
  const icon = AGENT_ICONS[live]
    ? <img src={AGENT_ICONS[live]} alt={live} draggable={false} className={`w-3.5 h-3.5 flex-shrink-0 object-contain ${AGENT_ICON_CLS}`} />
    : <PlainShellGlyph size={14} />;
  if (!fg?.mux) return icon;
  return <span className="relative inline-flex shrink-0">{icon}<MuxBadge mux={fg.mux} /></span>;
}
