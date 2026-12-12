"use client";

import { useState } from "react";
import { ArrowLeftRight, PinOff, RefreshCw } from "@/shared/components/ui/Icon";
import { PANEL_HEADER_H_CLASS } from "@/shared/constants/layout";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import RecentSessionsList, { useRecentRows } from "./RecentSessionsList";

// Desktop: the Recent sessions list pinned as a column between the panes and the right
// panel, so switching needs no popup. The session on screen stays listed, highlighted.
// Its order holds still while you click around: newcomers join at the bottom, gone ones
// drop out, and only the reload button re-sorts by recency.
export default function RecentSessionsDock({ width, currentId }) {
  const { t } = useI18n();
  const recentIds = useTerminalStore((s) => s.recentSessionIds);
  const [order, setOrder] = useState(recentIds);
  const kept = order.filter((id) => recentIds.includes(id));
  const added = recentIds.filter((id) => !order.includes(id)).reverse();
  const merged = added.length || kept.length !== order.length ? [...kept, ...added] : order;
  if (merged !== order) setOrder(merged);
  const rows = useRecentRows(true, merged);
  return (
    <div className="h-full flex flex-col terminal-sidebar-bg border-l border-border-subtle flex-shrink-0" style={{ width }}>
      <div className={`h-11 ${PANEL_HEADER_H_CLASS} pl-2.5 pr-1 flex items-center gap-1.5 border-b border-border-subtle flex-shrink-0`}>
        <ArrowLeftRight size={13} className="shrink-0 text-text-muted" />
        <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-text">{t("terminal.recentSessions")}</span>
        <button
          type="button"
          onClick={() => { vibrate(); setOrder(useTerminalStore.getState().recentSessionIds); }}
          title={t("terminal.recentResort")}
          aria-label={t("terminal.recentResort")}
          className="p-1 rounded-brand text-text-muted hover:text-text hover:bg-surface-2 transition-colors"
        >
          <RefreshCw size={13} />
        </button>
        <button
          type="button"
          onClick={() => { vibrate(); useTerminalStore.getState().setRecentPinned(false); }}
          title={t("terminal.recentUnpin")}
          aria-label={t("terminal.recentUnpin")}
          className="p-1 rounded-brand text-text-muted hover:text-text hover:bg-surface-2 transition-colors"
        >
          <PinOff size={14} />
        </button>
      </div>
      <RecentSessionsList rows={rows} currentId={currentId} className="flex-1 min-h-0 overflow-y-auto p-1" />
    </div>
  );
}
