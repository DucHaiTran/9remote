"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "@/shared/hooks/useBackClose";
import { ArrowLeftRight, X, Pin } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import { DESKTOP_BREAKPOINT } from "../constants/terminalConfig";
import RecentSessionsList, { useRecentRows } from "./RecentSessionsList";

// Quick switcher: the sessions shown most recently, on any host, without going back to
// the workspace list. Picking one jumps to its workspace (and host) like a sidebar tap.
// `includeCurrent`: off a terminal view (the home list) the newest entry is not on screen.
// `pinnable`: offer pinning the list as a desktop column (only where that column exists).
export default function RecentSessionsButton({ className = "", size = 16, buttonClassName = "p-1.5 -my-1 text-text", includeCurrent = false, pinnable = false }) {
  const { t } = useI18n();
  const jumpToSession = useTerminalStore((s) => s.jumpToSession);
  const rows = useRecentRows(includeCurrent);
  const [open, setOpen] = useState(false);

  useBackClose(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!jumpToSession || !rows.length) return null;
  const canPin = pinnable && typeof window !== "undefined" && window.innerWidth >= DESKTOP_BREAKPOINT;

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
              {canPin && (
                <button
                  onClick={() => { vibrate(); useTerminalStore.getState().setRecentPinned(true); setOpen(false); }}
                  title={t("terminal.recentPin")}
                  aria-label={t("terminal.recentPin")}
                  className="text-text-muted hover:text-text shrink-0 p-0.5"
                >
                  <Pin size={16} />
                </button>
              )}
              <button onClick={() => setOpen(false)} aria-label={t("common.close")} className="text-text-muted hover:text-text shrink-0">
                <X size={18} />
              </button>
            </div>
            <RecentSessionsList rows={rows} onPicked={() => setOpen(false)} className="max-h-[60vh] overflow-y-auto modal-scrollable p-1.5" />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
