"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ListTree, Copy, Check, GitFork, ChevronDown, ChevronRight, Loader2, ArrowUpDown, ChartColumn, ArrowUpToLine, ArrowDownToLine } from "@/shared/components/ui/Icon";
import { promptUsageFromEnd, cacheHitRate, percent, usd } from "../lib/usageStore";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { copyText } from "@/shared/utils/clipboard";
import { ModalShell } from "./modals/ModalShell";
import { PROMPT_OUTLINE } from "../constants";
import { formatDateTime } from "@/shared/utils/formatters";

const UNLOADED_PREFIX = "rp:";
const ACTION_BTN = "p-1.5 rounded-[3px] text-text-muted hover:text-text hover:bg-surface-2 transition-colors";

// Every prompt of the chat as a list; picking one jumps to it, its buttons expand/copy/fork in place.
export const PromptOutlineModal = memo(function PromptOutlineModal({ entries, activeId, onJump, onFork, onPromptText, usage = null, onOpenUsage = null, onClose }) {
  const { t } = useI18n();
  const activeRef = useRef(null);
  const listRef = useRef(null);
  // The list's two ends: the first prompt of the chat and the latest one.
  const scrollToEnd = (end) => {
    vibrate();
    const el = listRef.current;
    if (el) el.scrollTo({ top: end === "newest" ? el.scrollHeight : 0, behavior: "smooth" });
  };
  const [expanded, setExpanded] = useState({});
  const [fullText, setFullText] = useState({});
  const [loadingId, setLoadingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  // Prompts in conversation order, or the most expensive first.
  const [byCost, setByCost] = useState(false);
  const costOf = (i) => promptUsageFromEnd(usage, entries.length - 1 - i)?.costUsd || 0;
  const order = entries.map((p, i) => i);
  if (byCost) order.sort((a, b) => costOf(b) - costOf(a));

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
      actions={(
        <>
          <button type="button" onClick={() => scrollToEnd("oldest")} className="p-1.5 rounded-[4px] text-text-muted hover:text-text hover:bg-surface-2" title={t("sessions.promptOldest")}>
            <ArrowUpToLine size={13} />
          </button>
          <button type="button" onClick={() => scrollToEnd("newest")} className="p-1.5 rounded-[4px] text-text-muted hover:text-text hover:bg-surface-2" title={t("sessions.promptNewest")}>
            <ArrowDownToLine size={13} />
          </button>
          {usage?.prompts?.length > 0 && <button
            type="button"
            onClick={() => { vibrate(); setByCost((v) => !v); }}
            className={`flex items-center gap-1 px-1.5 py-1 rounded-[4px] text-[10.5px] hover:bg-surface-2 ${byCost ? "text-text bg-surface-2" : "text-text-muted"}`}
            title={t("ai.usageSortByCost")}
          >
            <ArrowUpDown size={12} /> $
          </button>}
          {onOpenUsage && (
            <button type="button" onClick={() => { vibrate(); onClose?.(); onOpenUsage(); }} className="p-1.5 rounded-[4px] text-text-muted hover:text-text hover:bg-surface-2" title={t("ai.usageDetails")}>
              <ChartColumn size={13} />
            </button>
          )}
        </>
      )}
    >
      <div ref={listRef} className="p-3 flex-1 overflow-y-auto flex flex-col gap-0.5 custom-scrollbar">
        {order.map((i) => {
          const p = entries[i];
          const u = promptUsageFromEnd(usage, entries.length - 1 - i);
          const isActive = p.id === activeId;
          const isOpen = Boolean(expanded[p.id]);
          const full = p.raw || fullText[p.id] || p.prompt;
          // When it was sent: the message's own stamp, else the transcript's usage record.
          const at = p.at || u?.at || null;
          return (
            <div
              key={p.id}
              ref={isActive ? activeRef : undefined}
              onClick={() => { vibrate(); onJump?.(p.id); onClose?.(); }}
              className={`modal-row items-start ${isActive ? "modal-row-active" : ""}`}
            >
              <span className="shrink-0 w-6 text-right text-[10px] font-mono text-text-subtle pt-0.5">{i + 1}</span>
              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                {at && <span className="text-[10px] font-mono text-text-subtle tabular-nums">{formatDateTime(at)}</span>}
                {isOpen
                  ? <span className="text-xs text-text break-words whitespace-pre-wrap select-text" onClick={(e) => e.stopPropagation()}>{full}</span>
                  : <span className="text-xs text-text break-words line-clamp-3">{p.prompt}</span>}
                {p.reply && !isOpen && <span className="text-[11px] text-text-muted truncate">{p.reply}</span>}
                {u?.calls > 0 && (
                  <span className="text-[10px] font-mono text-text-subtle">
                    <span className="text-text-muted">{usd(u.costUsd)}</span> · {t("ai.usageCallsN", { n: u.calls })} · {percent(cacheHitRate(u))} cache{u.expired ? " · ⚠" : ""}
                  </span>
                )}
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
