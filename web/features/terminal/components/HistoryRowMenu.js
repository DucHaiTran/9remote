"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles, Terminal, Trash2 } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import useClampedMenu from "@/shared/hooks/useClampedMenu";
import { isChatEngine } from "@/features/terminal/lib/modeSwitch";
import { HISTORY_ROW_LONG_PRESS_MS, HISTORY_ROW_MOVE_TOLERANCE_PX } from "@/features/terminal/constants/terminalConfig";

// A history row opens a chat-capable agent's conversation in its chat UI; the CLI is the menu's.
export const defaultOpenRow = (row) => (isChatEngine(row?.agent) ? { ...row, mode: "ui" } : row);
export const cliOpenRow = (row) => ({ ...row, mode: "cli" });

// Right-click or long-press on a row opens its menu. A long-press is followed by a click on
// some phones: `consumeLongPress()` in the row's onClick swallows that one.
export function useRowMenu() {
  const [menu, setMenu] = useState(null);
  const timer = useRef(null);
  const start = useRef(null);
  const fired = useRef(false);

  const open = (payload, x, y) => setMenu({ ...payload, x, y });
  const bind = (payload) => ({
    onContextMenu: (e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(timer.current); open(payload, e.clientX, e.clientY); },
    onPointerDown: (e) => {
      fired.current = false;
      if (e.pointerType === "mouse") return;
      start.current = { x: e.clientX, y: e.clientY };
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { fired.current = true; vibrate(); open(payload, start.current.x, start.current.y); }, HISTORY_ROW_LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      if (!start.current) return;
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > HISTORY_ROW_MOVE_TOLERANCE_PX) clearTimeout(timer.current);
    },
    onPointerUp: () => clearTimeout(timer.current),
    onPointerCancel: () => clearTimeout(timer.current)
  });
  const consumeLongPress = () => {
    if (!fired.current) return false;
    fired.current = false;
    return true;
  };
  return { menu, close: () => setMenu(null), bind, consumeLongPress };
}

// menu: { row, openId, x, y }. Open rows only offer delete — a second copy of a live
// conversation is never opened.
export default function HistoryRowMenu({ menu, onClose, onOpen, onDelete }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const pos = useClampedMenu(ref, menu?.x || 0, menu?.y || 0);
  if (!menu || typeof document === "undefined") return null;
  const { row, openId } = menu;
  const chat = isChatEngine(row.agent);
  const item = "w-full text-left px-2.5 py-1.5 text-xs rounded-[6px] flex items-center gap-2";
  const pick = (fn) => (e) => { e.stopPropagation(); vibrate(); onClose(); fn(); };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[90]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div
        ref={ref}
        role="menu"
        className="fixed z-[91] min-w-[190px] p-1 card-elev pop-in"
        style={{ left: pos.left, top: pos.top }}
      >
        {!openId && chat && (
          <button type="button" className={`${item} text-text hover:bg-surface-2/80`} onClick={pick(() => onOpen(defaultOpenRow(row)))}>
            <Sparkles size={13} /> {t("sessions.openAsUi")}
          </button>
        )}
        {!openId && (
          <button type="button" className={`${item} text-text hover:bg-surface-2/80`} onClick={pick(() => onOpen(cliOpenRow(row)))}>
            <Terminal size={13} /> {t("sessions.openInCli", { agent: row.agent })}
          </button>
        )}
        {onDelete && (
          <button type="button" className={`${item} text-red-500 hover:bg-red-500/10`} onClick={pick(() => onDelete(row, openId))}>
            <Trash2 size={13} /> {openId ? t("sessions.deleteHistoryClose") : t("agentHistory.delete")}
          </button>
        )}
      </div>
    </>,
    document.body
  );
}
