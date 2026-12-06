"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, X } from "@/shared/components/ui/Icon";
import { connOf } from "@/shared/transport/hostConn";
import { formatDateTime, formatMegabytes } from "@/shared/utils/formatters";
import ConfirmDialog from "@/shared/components/ui/ConfirmDialog";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import { useFleetStore } from "@/shared/stores/fleetStore";
import { statusVisual } from "@/shared/utils/statusVisual";
import SessionAgentIcon from "./SessionAgentIcon";

// Quick switcher: the sessions shown most recently, on any host, without going back to
// the workspace list. Picking one jumps to its workspace (and host) like a sidebar tap.
export default function RecentSessionsButton({ className = "", size = 16 }) {
  const { t } = useI18n();
  const recentIds = useTerminalStore((s) => s.recentSessionIds);
  const agentBySession = useTerminalStore((s) => s.agentBySession);
  const jumpToSession = useTerminalStore((s) => s.jumpToSession);
  const hosts = useFleetStore((s) => s.hosts);
  const currentKey = useFleetStore((s) => s.currentKey);
  const [open, setOpen] = useState(false);
  // Each row's conversation (last activity, size), asked of its host when the list opens.
  const [info, setInfo] = useState({});
  const ref = useRef(null);
  // Close only: the terminal goes, its conversation stays in history.
  const [closing, setClosing] = useState(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // The newest entry is the session on screen; the list is about going elsewhere.
  const rows = useMemo(() => {
    const out = [];
    for (const id of recentIds.slice(1)) {
      for (const h of Object.values(hosts)) {
        const s = (h.sessions || []).find((x) => x.id === id);
        if (!s) continue;
        const ws = (h.workspaces || []).find((w) => w.id === s.workspaceId);
        out.push({ s, host: h, wsName: ws?.name || null, status: h.statusMap?.[id] });
        break;
      }
    }
    return out;
  }, [recentIds, hosts]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    for (const { s, host } of rows) {
      connOf(host.key).bus?.emit("getSessionConversationInfo", { sessionId: s.id }, (res) => {
        if (live && res?.success && res.conversationId) setInfo((m) => ({ ...m, [s.id]: res }));
      });
    }
    return () => { live = false; };
  }, [open, rows]);

  if (!jumpToSession || !rows.length) return null;

  const pick = ({ s, host }) => {
    vibrate();
    setOpen(false);
    if (host.key !== currentKey) useFleetStore.getState().ensureHost(host.key);
    jumpToSession(s.id);
  };

  return (
    <div ref={ref} className={`relative flex-shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => { vibrate(); setOpen((v) => !v); }}
        className="p-1.5 -my-1 text-text hover:bg-surface-2 rounded-brand transition duration-150 ease-out active:scale-[0.94]"
        title={t("terminal.recentSessions")}
      >
        <ArrowLeftRight size={size} />
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+6px)] w-[260px] max-w-[85vw] max-h-[60vh] overflow-y-auto bg-surface border border-border-subtle rounded-brand shadow-xl z-50 p-1">
          <div className="px-2 py-1 text-[10px] text-text-muted uppercase tracking-wider">{t("terminal.recentSessions")}</div>
          {rows.map((row) => {
            const v = statusVisual(row.status?.state || "idle");
            const sub = [row.host.key !== currentKey ? row.host.label || row.host.key : null, row.wsName].filter(Boolean).join(" · ");
            const conv = info[row.s.id];
            const meta = conv ? [formatDateTime(conv.updatedAt), formatMegabytes(conv.size)].filter(Boolean).join(" · ") : "";
            return (
              <div
                key={row.s.id}
                role="button"
                tabIndex={0}
                onClick={() => pick(row)}
                onKeyDown={(e) => { if (e.key === "Enter") pick(row); }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-brand text-left cursor-pointer hover:bg-surface-2 active:bg-surface-2"
              >
                <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 term-dot ${v.cls}`} style={{ background: v.dot }} />
                <SessionAgentIcon sessionId={row.s.id} agent={agentBySession?.[row.s.id] ?? row.s.agent} tool={row.status?.tool} fg={row.status?.fg} />
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="text-xs text-text truncate">{row.s.name || t("terminal.defaultName")}</span>
                  {sub && <span className="text-[10px] text-text-subtle truncate">{sub}</span>}
                  {meta && <span className="font-mono text-[10px] text-text-subtle truncate tabular-nums">{meta}</span>}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    vibrate();
                    setOpen(false);
                    setClosing(row.s);
                  }}
                  className="shrink-0 p-1 rounded-[4px] text-danger hover:bg-danger/10 transition-colors"
                  title={t("sessions.closeOnlyTitle")}
                  aria-label={t("sessions.closeOnlyTitle")}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        isOpen={Boolean(closing)}
        onClose={() => setClosing(null)}
        onConfirm={() => useTerminalStore.getState().closeSessionFor?.(closing.id)}
        title={t("sessions.closeOnlyTitle")}
        message={t("sessions.closeOnlyMessage", { name: closing?.name || t("terminal.defaultName") })}
        confirmText={t("common.close")}
      />
    </div>
  );
}
