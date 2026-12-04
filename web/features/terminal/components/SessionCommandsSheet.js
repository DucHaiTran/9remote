"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Play, Loader2 } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useBackClose } from "@/shared/hooks/useBackClose";
import { SESSION_COMMANDS_TIMEOUT_MS } from "../constants/terminalConfig";

// The phone's history key: what this terminal ran (newest first), then the host's shell
// history. Tapping a row types it onto the shell's line to edit; ▶ runs it.
export default function SessionCommandsSheet({ bus, sessionId, onPick, onClose }) {
  useBackClose(onClose);
  const { t } = useI18n();
  const [data, setData] = useState(null);

  useEffect(() => {
    const fail = { session: [], shell: [], error: true };
    if (!bus?.emit) { setData(fail); return; }
    let done = false;
    // A host from before this feature has no handler and never acks.
    const timer = setTimeout(() => { if (!done) { done = true; setData(fail); } }, SESSION_COMMANDS_TIMEOUT_MS);
    bus.emit("getSessionCommands", { sessionId }, (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setData(res?.success ? res : fail);
    });
    return () => clearTimeout(timer);
  }, [bus, sessionId]);

  const sessionSet = new Set(data?.session || []);
  const sections = data ? [
    { title: t("mobileKeyboard.qk_historyThisTerminal"), items: data.session },
    { title: t("mobileKeyboard.qk_historyShell"), items: (data.shell || []).filter((c) => !sessionSet.has(c)) }
  ] : [];

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="modal-overlay z-[100] items-end sm:items-center">
      <div className="absolute inset-0 scrim fade-in" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative card-elev w-full max-w-md max-h-[70vh] flex flex-col pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
          <h3 className="text-[14px] font-semibold text-text">{t("mobileKeyboard.qk_historyTitle")}</h3>
          <button onClick={onClose} aria-label={t("common.close")} className="p-1 -mr-1 text-text-muted hover:text-text hover:bg-surface-2 rounded-[3px]">
            <X size={14} />
          </button>
        </div>
        <div className="overflow-y-auto modal-scrollable px-2 pb-3">
          {!data && <div className="flex justify-center py-6"><Loader2 size={18} className="animate-spin text-text-muted" /></div>}
          {data?.error && <p className="px-2 py-4 text-xs text-text-muted">{t("mobileKeyboard.qk_historyUnavailable")}</p>}
          {sections.map((sec) => sec.items.length > 0 && (
            <div key={sec.title} className="mb-2">
              <p className="px-2 py-1 text-[10px] uppercase tracking-wider text-text-subtle">{sec.title}</p>
              {sec.items.map((cmd) => (
                <div key={cmd} className="flex items-center gap-1 rounded-brand hover:bg-surface-2 active:bg-surface-2">
                  <button
                    type="button"
                    onClick={() => { vibrate(); onPick(cmd, false); }}
                    className="flex-1 min-w-0 text-left px-2 py-2 font-mono text-[12px] text-text truncate"
                    title={cmd}
                  >
                    {cmd}
                  </button>
                  <button
                    type="button"
                    onClick={() => { vibrate(); onPick(cmd, true); }}
                    className="p-2 text-brand-500 shrink-0"
                    title={t("mobileKeyboard.qk_run")}
                  >
                    <Play size={14} />
                  </button>
                </div>
              ))}
            </div>
          ))}
          {data && !data.error && !sections.some((s) => s.items.length) && (
            <p className="px-2 py-4 text-xs text-text-muted">{t("mobileKeyboard.qk_historyEmpty")}</p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
