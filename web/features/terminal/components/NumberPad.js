"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { X, Delete, CornerDownLeft } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useBackClose } from "@/shared/hooks/useBackClose";
import { NUMPAD_MAX } from "../constants/terminalConfig";

const NUMBERS = Array.from({ length: NUMPAD_MAX + 1 }, (_, i) => String(i));
const BTN = "h-11 flex items-center justify-center rounded-[3px] text-[15px] font-semibold bg-surface-2 text-text active:bg-surface-3";

// Quick number picker (byobu / fzf / select menus). Auto-Enter on: one tap sends the
// number and Enter. Off: taps build a number here, sent by the Enter button.
export default function NumberPad({ autoEnter, onAutoEnterChange, onSend, onClose }) {
  useBackClose(onClose);
  const { t } = useI18n();
  const [typed, setTyped] = useState("");

  const tapNumber = (n) => {
    vibrate();
    if (autoEnter) { onSend(n, true); onClose(); return; }
    setTyped((s) => s + n);
  };
  const enter = () => {
    vibrate();
    onSend(typed, true);
    onClose();
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="modal-overlay z-[100] items-end">
      <div className="absolute inset-0 scrim fade-in" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative card-elev w-full max-w-md p-3 pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-2">
          <label className="flex items-center gap-2 text-[13px] text-text select-none flex-1">
            <input type="checkbox" checked={autoEnter} onChange={(e) => onAutoEnterChange(e.target.checked)} />
            {t("mobileKeyboard.num_autoEnter")}
          </label>
          <button onClick={onClose} aria-label={t("common.close")} className="p-1 text-text-muted hover:text-text hover:bg-surface-2 rounded-[3px]">
            <X size={14} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {NUMBERS.map((n) => (
            <button key={n} type="button" onClick={() => tapNumber(n)} className={BTN}>{n}</button>
          ))}
        </div>
        <div className="flex items-center gap-1 mt-2">
          <div className="flex-1 h-11 px-3 flex items-center rounded-[3px] bg-surface-2/60 font-mono text-[15px] text-text truncate">
            {typed || <span className="text-text-subtle text-[12px] font-sans">{autoEnter ? t("mobileKeyboard.num_hintAuto") : t("mobileKeyboard.num_hintCompose")}</span>}
          </div>
          <button type="button" aria-label="Backspace" onClick={() => { vibrate(); setTyped((s) => s.slice(0, -1)); }} className={`${BTN} w-14`}>
            <Delete size={18} />
          </button>
          <button type="button" aria-label="Enter" onClick={enter} className={`${BTN} w-16 !bg-brand-500 !text-white`}>
            <CornerDownLeft size={18} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
