"use client";

import { createPortal } from "react-dom";
import Icon, { X, Plus, Pencil, Trash2 } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useBackClose } from "@/shared/hooks/useBackClose";
import { TERMINAL_KEY_POOL, QUICK_KEY_PICKER_GROUPS, QUICK_KEY_ICONS } from "../constants/terminalConfig";

const POOL = new Map(TERMINAL_KEY_POOL.map((k) => [k.id, k]));
const CHIP = "h-9 min-w-0 px-1 flex items-center justify-center rounded-[3px] text-[12px] font-medium bg-surface-2 text-text active:bg-surface-3";

// What a page-2 grid slot holds: one of your command keys, a new command, or a built-in key.
// `slot` is the key there now (null = empty); `commands` are the command keys to pick from.
export default function QuickKeyPicker({ slot, commands, onPickKey, onPickCommand, onNewCommand, onEditCommand, onClear, onClose }) {
  useBackClose(onClose);
  const { t } = useI18n();
  const pick = (fn) => () => { vibrate(); fn(); };
  const isCommand = slot && slot.type !== "key";

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="modal-overlay z-[100]">
      <div className="absolute inset-0 scrim fade-in" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative card-elev w-full max-w-md p-4 my-auto max-h-[85vh] overflow-y-auto pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2 mb-2">
          <h3 className="text-[14px] font-semibold text-text truncate">
            {slot ? t("mobileKeyboard.qk_changeTitle", { label: slot.label }) : t("mobileKeyboard.qk_pickTitle")}
          </h3>
          <button onClick={onClose} aria-label={t("common.close")} className="p-1 -mr-1 -mt-1 text-text-muted hover:text-text hover:bg-surface-2 rounded-[3px]">
            <X size={14} />
          </button>
        </div>
        <p className="text-[11px] text-text-subtle mb-3">{t("mobileKeyboard.qk_dragHint")}</p>

        {slot && (
          <div className="flex gap-2 mb-3">
            {isCommand && (
              <button onClick={pick(onEditCommand)} className="flex-1 py-2 text-[13px] text-text bg-surface-2 rounded-brand flex items-center justify-center gap-1.5">
                <Pencil size={13} /> {t("mobileKeyboard.qk_editCommand")}
              </button>
            )}
            <button onClick={pick(onClear)} className="flex-1 py-2 text-[13px] text-red-500 bg-red-500/10 rounded-brand flex items-center justify-center gap-1.5">
              <Trash2 size={13} /> {t("mobileKeyboard.qk_clear")}
            </button>
          </div>
        )}

        <div className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">{t("mobileKeyboard.qk_pickCommands")}</div>
        <div className="flex flex-col gap-1 mb-3">
          <button onClick={pick(onNewCommand)} className="flex items-center gap-2 px-2 py-2 rounded-brand bg-brand-500/15 text-brand-500 text-[13px] font-medium">
            <Plus size={14} /> {t("mobileKeyboard.qk_newCommand")}
          </button>
          {commands.filter((c) => c.id !== slot?.id).map((c) => (
            <button key={c.id} onClick={pick(() => onPickCommand(c))} className="flex items-center gap-2 px-2 py-1.5 rounded-brand bg-surface-2 text-left active:bg-surface-3">
              <span className="text-[13px] font-medium text-text shrink-0 max-w-[40%] truncate">{c.label}</span>
              <span className="text-[11px] font-mono text-text-subtle truncate">{c.command}</span>
            </button>
          ))}
        </div>

        {QUICK_KEY_PICKER_GROUPS.map((g) => (
          <div key={g.id} className="mb-3">
            <div className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">{t(`mobileKeyboard.qk_grp_${g.id}`)}</div>
            <div className="grid grid-cols-6 gap-1">
              {g.ids.map((id) => {
                const k = POOL.get(id);
                if (!k) return null;
                const current = slot?.type === "key" && slot.keyId === id;
                return (
                  <button key={id} onClick={pick(() => onPickKey(k))} title={k.label} className={`${CHIP} ${current ? "ring-1 ring-brand-500 text-brand-500" : ""}`}>
                    {QUICK_KEY_ICONS[id] ? <Icon name={QUICK_KEY_ICONS[id]} size={15} /> : <span className="truncate">{k.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>,
    document.body
  );
}
