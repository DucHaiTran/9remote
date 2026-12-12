"use client";

import { ArrowLeftRight, PinOff } from "@/shared/components/ui/Icon";
import { PANEL_HEADER_H_CLASS } from "@/shared/constants/layout";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import RecentSessionsList, { useRecentRows } from "./RecentSessionsList";

// Desktop: the Recent sessions list pinned as a column between the panes and the right
// panel, so switching needs no popup. The session on screen stays listed, highlighted.
export default function RecentSessionsDock({ width, currentId }) {
  const { t } = useI18n();
  const rows = useRecentRows(true);
  return (
    <div className="h-full flex flex-col terminal-sidebar-bg border-l border-border-subtle flex-shrink-0" style={{ width }}>
      <div className={`h-11 ${PANEL_HEADER_H_CLASS} pl-2.5 pr-1 flex items-center gap-1.5 border-b border-border-subtle flex-shrink-0`}>
        <ArrowLeftRight size={13} className="shrink-0 text-text-muted" />
        <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-text">{t("terminal.recentSessions")}</span>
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
