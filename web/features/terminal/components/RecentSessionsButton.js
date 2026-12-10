"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "@/shared/hooks/useBackClose";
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
// `includeCurrent`: off a terminal view (the home list) the newest entry is not on screen.
export default function RecentSessionsButton({ className = "", size = 16, buttonClassName = "p-1.5 -my-1 text-text", includeCurrent = false }) {
  const { t } = useI18n();
  const recentIds = useTerminalStore((s) => s.recentSessionIds);
  const agentBySession = useTerminalStore((s) => s.agentBySession);
  const jumpToSession = useTerminalStore((s) => s.jumpToSession);
  const closeSessionFor = useTerminalStore((s) => s.closeSessionFor);
  const hosts = useFleetStore((s) => s.hosts);
  const currentKey = useFleetStore((s) => s.currentKey);
  const [open, setOpen] = useState(false);
  // Each row's conversation (last activity, size), asked of its host when the list opens.
  const [info, setInfo] = useState({});
  // Close only: the terminal goes, its conversation stays in history.
  const [closing, setClosing] = useState(null);

  useBackClose(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  // The newest entry is the session on screen; the list is about going elsewhere.
  const rows = useMemo(() => {
    const out = [];
    for (const id of recentIds.slice(includeCurrent ? 0 : 1)) {
      for (const h of Object.values(hosts)) {
        const s = (h.sessions || []).find((x) => x.id === id);
        if (!s) continue;
        const ws = (h.workspaces || []).find((w) => w.id === s.workspaceId);
        out.push({ s, host: h, wsName: ws?.name || null, status: h.statusMap?.[id] });
        break;
      }
    }
    return out;
  }, [recentIds, hosts, includeCurrent]);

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
    <div className={`relative flex-shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => { vibrate(); setOpen((v) => !v); }}
        className={`${buttonClassName} hover:bg-surface-2 rounded-brand transition duration-150 ease-out active:scale-[0.94]`}
        title={t("terminal.recentSessions")}
      >
        <ArrowLeftRight size={size} />
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="modal-overlay z-[60] scrim fade-in" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            className="card-elev w-[26rem] max-w-full overflow-hidden flex flex-col my-auto pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 pt-4 pb-2 flex items-center gap-2 border-b border-border-subtle">
              <ArrowLeftRight size={14} className="shrink-0 text-text-muted" />
              <h2 className="flex-1 text-sm font-semibold text-text">{t("terminal.recentSessions")}</h2>
              <button onClick={() => setOpen(false)} aria-label={t("common.close")} className="text-text-muted hover:text-text shrink-0">
                <X size={18} />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto modal-scrollable p-1.5">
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
                    {closeSessionFor && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        vibrate();
                        setOpen(false);
                        setClosing(row.s);
                      }}
                      className="shrink-0 p-1 rounded-[4px] text-danger hover:bg-danger/10 transition-colors"
                      title={t("sessions.closeTitle")}
                      aria-label={t("sessions.closeTitle")}
                    >
                      <X size={14} />
                    </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>,
        document.body
      )}
      <ConfirmDialog
        isOpen={Boolean(closing)}
        onClose={() => setClosing(null)}
        onConfirm={() => useTerminalStore.getState().closeSessionFor?.(closing.id)}
        title={t("sessions.closeTitle")}
        message={t("sessions.closeMessage", { name: closing?.name || t("terminal.defaultName") })}
        confirmText={t("common.close")}
      />
    </div>
  );
}
