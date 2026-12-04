"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { X, Trash2 } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useBackClose } from "@/shared/hooks/useBackClose";
import { QUICK_KEY_SCOPES, QUICK_KEY_LABEL_MAX, QUICK_KEY_COMMAND_MAX, PLATFORM_NAMES } from "../constants/terminalConfig";

// Assign a command to a phone grid key: the name on the button, the command it types,
// whether Enter follows, and where it is kept (see lib/quickKeys.js for the scopes).
export default function QuickKeyEditor({ initial, platform, workspacePath, onSave, onDelete, onClose }) {
  useBackClose(onClose);
  const { t } = useI18n();
  const [label, setLabel] = useState(initial?.label || "");
  const [command, setCommand] = useState(initial?.command || "");
  const [enter, setEnter] = useState(initial ? initial.enter !== false : true);
  const [scope, setScope] = useState(initial?.scope || "all");

  // A folder scope needs a folder; an OS scope needs to know the host's OS.
  const scopes = QUICK_KEY_SCOPES.filter((s) => (s !== "workspace" || workspacePath) && (s !== "os" || platform));
  const scopeLabel = (s) => (s === "os" ? t("quickKeys.scope_os", { os: PLATFORM_NAMES[platform] || platform }) : t(`mobileKeyboard.qk_scope_${s}`));
  const canSave = label.trim() && command.trim();

  const submit = () => {
    if (!canSave) return;
    vibrate();
    onSave({
      ...(initial || {}),
      label: label.trim(),
      command,
      enter,
      scope,
      ...(scope === "os" ? { os: platform } : {}),
      ...(scope === "workspace" ? { workspacePath } : {})
    });
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="modal-overlay z-[100]">
      <div className="absolute inset-0 scrim fade-in" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative card-elev w-full max-w-sm p-5 my-auto overflow-y-auto pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2 mb-3">
          <h3 className="text-[14px] font-semibold text-text">{initial ? t("mobileKeyboard.qk_editTitle") : t("mobileKeyboard.qk_newTitle")}</h3>
          <button onClick={onClose} aria-label={t("common.close")} className="p-1 -mr-1 -mt-1 text-text-muted hover:text-text hover:bg-surface-2 rounded-[3px]">
            <X size={14} />
          </button>
        </div>
        <label className="block text-[11px] text-text-muted mb-1">{t("mobileKeyboard.qk_label")}</label>
        <input
          autoFocus
          value={label}
          maxLength={QUICK_KEY_LABEL_MAX}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="GIT ST"
          className="w-full bg-surface-2 border border-border-subtle rounded-brand px-3 py-2 text-sm text-text outline-none focus:border-brand-500"
        />
        <label className="block text-[11px] text-text-muted mt-3 mb-1">{t("mobileKeyboard.qk_command")}</label>
        <textarea
          value={command}
          maxLength={QUICK_KEY_COMMAND_MAX}
          onChange={(e) => setCommand(e.target.value)}
          rows={3}
          placeholder="git status"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full bg-surface-2 border border-border-subtle rounded-brand px-3 py-2 text-sm font-mono text-text outline-none focus:border-brand-500 resize-none"
        />
        <label className="flex items-center gap-2 mt-2 text-[13px] text-text select-none">
          <input type="checkbox" checked={enter} onChange={(e) => setEnter(e.target.checked)} />
          {t("mobileKeyboard.qk_sendEnter")}
        </label>
        <label className="block text-[11px] text-text-muted mt-3 mb-1">{t("mobileKeyboard.qk_scope")}</label>
        <div className="flex flex-col gap-1">
          {scopes.map((s) => (
            <label key={s} className={`flex items-start gap-2 px-2 py-1.5 rounded-brand text-[13px] cursor-pointer ${scope === s ? "bg-brand-500/15 text-text" : "text-text-muted"}`}>
              <input type="radio" name="quickKeyScope" checked={scope === s} onChange={() => setScope(s)} className="mt-0.5" />
              <span className="flex flex-col">
                <span>{scopeLabel(s)}</span>
                <span className="text-[11px] text-text-subtle">{t(`mobileKeyboard.qk_scopeHint_${s}`)}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex gap-2 mt-4">
          {initial && (
            <button onClick={() => { vibrate(); onDelete(initial); }} className="px-3 py-2 text-sm text-red-500 bg-red-500/10 rounded-brand flex items-center gap-1.5" title={t("common.delete")}>
              <Trash2 size={14} />
            </button>
          )}
          <button onClick={submit} disabled={!canSave} className="flex-1 py-2 text-sm font-semibold text-white bg-brand-500 rounded-brand disabled:opacity-40">
            {t("common.save")}
          </button>
          <button onClick={onClose} className="flex-1 py-2 text-sm text-text-muted bg-surface-2 rounded-brand">
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
