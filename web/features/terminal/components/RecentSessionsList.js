"use client";

import { useEffect, useMemo, useState } from "react";
import { X, MoreHorizontal, Pencil, Copy, EyeOff } from "@/shared/components/ui/Icon";
import PromptDialog from "@/shared/components/ui/PromptDialog";
import ConfirmDialog from "@/shared/components/ui/ConfirmDialog";
import { copyText } from "@/shared/utils/clipboard";
import { copySessionId } from "@/features/terminal/lib/copySessionId";
import { connOf } from "@/shared/transport/hostConn";
import { formatDateTime, formatMegabytes } from "@/shared/utils/formatters";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import { useFleetStore } from "@/shared/stores/fleetStore";
import { statusVisual } from "@/shared/utils/statusVisual";
import SessionAgentIcon from "./SessionAgentIcon";

// Sessions shown most recently, on any host, each with a ⋯ strip (rename / copy path /
// close). Shared by the Recent popup and the desktop's pinned column.
// `includeCurrent`: also list the newest entry (the session on screen), marked as current.
const CONVERSATION_ID_SHORT = 8;

export function useRecentRows(includeCurrent, ids = null) {
  const storeIds = useTerminalStore((s) => s.recentSessionIds);
  const recentIds = ids || storeIds;
  const hosts = useFleetStore((s) => s.hosts);
  return useMemo(() => {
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
}

export default function RecentSessionsList({ rows, currentId = null, onPicked, className = "" }) {
  const { t } = useI18n();
  const agentBySession = useTerminalStore((s) => s.agentBySession);
  const jumpToSession = useTerminalStore((s) => s.jumpToSession);
  const closeSessionFor = useTerminalStore((s) => s.closeSessionFor);
  const renameSessionFor = useTerminalStore((s) => s.renameSessionFor);
  const currentKey = useFleetStore((s) => s.currentKey);
  // Each row's conversation (last activity, size), asked of its host when the list mounts.
  const [info, setInfo] = useState({});
  // Close only: the terminal goes, its conversation stays in history.
  const [closing, setClosing] = useState(null);
  const [actionsFor, setActionsFor] = useState(null);
  const [renaming, setRenaming] = useState(null); // { id, name, value }

  const rowKey = rows.map((r) => r.s.id).join(",");
  useEffect(() => {
    let live = true;
    for (const { s, host } of rows) {
      connOf(host.key).bus?.emit("getSessionConversationInfo", { sessionId: s.id }, (res) => {
        if (live && res?.success && res.conversationId) setInfo((m) => ({ ...m, [s.id]: res }));
      });
    }
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKey]);

  const pick = ({ s, host }) => {
    vibrate();
    onPicked?.();
    if (host.key !== currentKey) useFleetStore.getState().ensureHost(host.key);
    jumpToSession?.(s.id);
  };

  const actionCls = "flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-brand text-xs hover:bg-surface-3 transition-colors";

  return (
    <div className={className}>
      {rows.map((row) => {
        const v = statusVisual(row.status?.state || "idle");
        const sub = [row.host.key !== currentKey ? row.host.label || row.host.key : null, row.wsName].filter(Boolean).join(" · ");
        const conv = info[row.s.id];
        const meta = conv ? [formatDateTime(conv.updatedAt), formatMegabytes(conv.size)].filter(Boolean).join(" · ") : "";
        const isCurrent = row.s.id === currentId;
        return (
          <div key={row.s.id}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => pick(row)}
              onKeyDown={(e) => { if (e.key === "Enter") pick(row); }}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-brand text-left cursor-pointer hover:bg-surface-2 active:bg-surface-2 ${isCurrent ? "bg-surface-2" : ""}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 term-dot ${v.cls}`} style={{ background: v.dot }} />
              <SessionAgentIcon sessionId={row.s.id} agent={agentBySession?.[row.s.id] ?? row.s.agent} tool={row.status?.tool} fg={row.status?.fg} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className={`text-xs truncate ${isCurrent ? "text-text font-semibold" : "text-text"}`}>{row.s.name || t("terminal.defaultName")}</span>
                {sub && <span className="text-[10px] text-text-subtle truncate">{sub}</span>}
                {meta && <span className="font-mono text-[10px] text-text-subtle truncate tabular-nums">{meta}</span>}
              </span>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); vibrate(); setActionsFor(actionsFor === row.s.id ? null : row.s.id); }}
                className={`shrink-0 p-1 rounded-[4px] text-text-muted hover:text-text hover:bg-surface-3 transition-colors ${actionsFor === row.s.id ? "bg-surface-3 text-text" : ""}`}
                title={t("git.moreActions")}
                aria-label={t("git.moreActions")}
              >
                <MoreHorizontal size={14} />
              </button>
            </div>
            {actionsFor === row.s.id && (
              <div className="flex flex-wrap gap-1 mx-2 mb-1 p-1 rounded-brand bg-surface-2">
                {/* Same caption as the other session menus: host version, conversation id and size. */}
                <div className="w-full px-1.5 pt-0.5 pb-1 border-b border-border-subtle text-[10px] font-mono text-text-subtle flex flex-col gap-0.5 min-w-0">
                  {row.host.version && <span className="truncate">Host {row.host.label || "Local"}: {row.host.version}</span>}
                  <span className="truncate select-text" title={conv?.conversationId || row.s.id}>
                    {(conv?.conversationId || row.s.id).slice(0, CONVERSATION_ID_SHORT)}{conv?.size ? ` · ${formatMegabytes(conv.size)}` : ""}
                  </span>
                </div>
                {renameSessionFor && (
                  <button type="button" className={`${actionCls} text-text`} onClick={() => { vibrate(); setRenaming({ id: row.s.id, name: row.s.name || "", value: row.s.name || "" }); }}>
                    <Pencil size={13} /> {t("common.rename")}
                  </button>
                )}
                <button
                  type="button"
                  className={`${actionCls} text-text`}
                  onClick={() => {
                    vibrate();
                    const path = useTerminalStore.getState().cwdBySession?.[row.s.id] || row.s.cwd || row.s.workspacePath;
                    if (path) copyText(path).catch(() => {});
                    setActionsFor(null);
                  }}
                >
                  <Copy size={13} /> {t("files.copyPath")}
                </button>
                <button
                  type="button"
                  className={`${actionCls} text-text`}
                  onClick={() => {
                    vibrate();
                    copySessionId(connOf(row.host.key).bus, row.s.id, info[row.s.id]?.conversationId);
                    setActionsFor(null);
                  }}
                >
                  <Copy size={13} /> {t("sessions.copySessionId")}
                </button>
                <button
                  type="button"
                  className={`${actionCls} text-text`}
                  onClick={() => { vibrate(); useTerminalStore.getState().removeRecentSession(row.s.id); setActionsFor(null); }}
                >
                  <EyeOff size={13} /> {t("terminal.recentRemove")}
                </button>
                {closeSessionFor && (
                  <button type="button" className={`${actionCls} text-danger`} onClick={() => { vibrate(); setClosing(row.s); setActionsFor(null); }}>
                    <X size={13} /> {t("common.close")}
                  </button>
                )}
                <button type="button" className={`${actionCls} text-text-muted`} onClick={() => { vibrate(); setActionsFor(null); }}>
                  {t("common.cancel")}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {renaming && (
        <PromptDialog
          title={t("sessions.editName")}
          placeholder={renaming.name}
          value={renaming.value}
          onChange={(value) => setRenaming({ ...renaming, value })}
          onSubmit={() => { const name = renaming.value.trim(); if (name) renameSessionFor?.(renaming.id, name); setRenaming(null); setActionsFor(null); }}
          onClose={() => setRenaming(null)}
        />
      )}
      <ConfirmDialog
        isOpen={Boolean(closing)}
        onClose={() => setClosing(null)}
        onConfirm={() => closeSessionFor?.(closing.id)}
        title={t("sessions.closeTitle")}
        message={t("sessions.closeMessage", { name: closing?.name || t("terminal.defaultName") })}
        confirmText={t("common.close")}
      />
    </div>
  );
}
