"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ListTree, Copy, Check, GitFork, ChevronDown, ChevronRight, Loader2 } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { copyText } from "@/shared/utils/clipboard";
import { ModalShell } from "./modals/ModalShell";
import { PROMPT_OUTLINE } from "../constants";

const UNLOADED_PREFIX = "rp:";
const ACTION_BTN = "p-1.5 rounded-[3px] text-text-muted hover:text-text hover:bg-surface-2 transition-colors";

// Every prompt of the chat as a list; picking one jumps to it, its buttons expand/copy/fork in place.
export const PromptOutlineModal = memo(function PromptOutlineModal({ entries, activeId, onJump, onFork, onPromptText, onClose }) {
  const { t } = useI18n();
  const activeRef = useRef(null);
  const [expanded, setExpanded] = useState({});
  const [fullText, setFullText] = useState({});
  const [loadingId, setLoadingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  useEffect(() => { activeRef.current?.scrollIntoView({ block: "center" }); }, []);

  // The whole prompt: the loaded message, else the host's transcript (the list holds 200 chars).
  const getFull = async (p) => {
    if (p.raw) return p.raw;
    if (fullText[p.id] != null) return fullText[p.id];
    if (!p.id.startsWith(UNLOADED_PREFIX) || !onPromptText) return p.prompt;
    setLoadingId(p.id);
    const text = await onPromptText(p.id.slice(UNLOADED_PREFIX.length));
    setLoadingId(null);
    const full = text || p.prompt;
    setFullText((m) => ({ ...m, [p.id]: full }));
    return full;
  };

  const toggle = async (p) => {
    vibrate();
    if (expanded[p.id]) return setExpanded((m) => ({ ...m, [p.id]: false }));
    await getFull(p);
    setExpanded((m) => ({ ...m, [p.id]: true }));
  };

  const copy = async (p) => {
    vibrate();
    await copyText(await getFull(p));
    setCopiedId(p.id);
    setTimeout(() => setCopiedId((id) => (id === p.id ? null : id)), PROMPT_OUTLINE.COPIED_MS);
  };

  return (
    <ModalShell
      icon={<ListTree size={14} />}
      title={t("sessions.promptOutline")}
      subtitle={t("sessions.promptCount", { count: entries.length })}
      maxWidth="max-w-xl"
      onClose={onClose}
    >
      <div className="p-3 flex-1 overflow-y-auto flex flex-col gap-0.5 custom-scrollbar">
        {entries.map((p, i) => {
          const isActive = p.id === activeId;
          const isOpen = Boolean(expanded[p.id]);
          const full = p.raw || fullText[p.id] || p.prompt;
          return (
            <div
              key={p.id}
              ref={isActive ? activeRef : undefined}
              onClick={() => { vibrate(); onJump?.(p.id); onClose?.(); }}
              className={`modal-row items-start ${isActive ? "modal-row-active" : ""}`}
            >
              <span className="shrink-0 w-6 text-right text-[10px] font-mono text-text-subtle pt-0.5">{i + 1}</span>
              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                {isOpen
                  ? <span className="text-xs text-text break-words whitespace-pre-wrap select-text" onClick={(e) => e.stopPropagation()}>{full}</span>
                  : <span className="text-xs text-text break-words line-clamp-3">{p.prompt}</span>}
                {p.reply && !isOpen && <span className="text-[11px] text-text-muted truncate">{p.reply}</span>}
              </span>
              <span className="shrink-0 flex items-start -mr-1 -mt-1" onClick={(e) => e.stopPropagation()}>
                <button type="button" className={ACTION_BTN} onClick={() => toggle(p)} title={t(isOpen ? "sessions.promptCollapse" : "sessions.promptExpand")}>
                  {loadingId === p.id ? <Loader2 size={13} className="animate-spin" /> : isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
                <button type="button" className={ACTION_BTN} onClick={() => copy(p)} title={t("sessions.promptCopy")}>
                  {copiedId === p.id ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                </button>
                {onFork && (
                  <button type="button" className={ACTION_BTN} onClick={() => { vibrate(); onFork(entries.length - 1 - i); }} title={t("sessions.promptFork")}>
                    <GitFork size={13} />
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
});
