"use client";

import { useEffect, useRef, useState } from "react";
import { useAiStore } from "@/shared/stores/aiStore";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { ChartColumn } from "@/shared/components/ui/Icon";
import { contextFill, contextUsedTokens, formatTokens } from "../lib/liveStatus";
import { CONTEXT_FILL_WARN, CONTEXT_FILL_DANGER } from "../constants";

const fillColor = (fill) => (fill >= CONTEXT_FILL_DANGER ? "#ef4444" : fill >= CONTEXT_FILL_WARN ? "#f59e0b" : "#10b981");

// Status-bar readout of a chat's token use: how full the context window is; tap for the
// breakdown (last turn, cache, session totals, API-equivalent cost, model).
export function AiUsageMeter({ sessionId, onOpenDetails = null }) {
  const { t } = useI18n();
  const stats = useAiStore((s) => s.bySession[sessionId]?.stats);
  const model = useAiStore((s) => s.bySession[sessionId]?.metadata?.model);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const used = contextUsedTokens(stats || {});
  if (!stats || !used) return null;
  const fill = contextFill(stats);
  const pct = fill === null ? null : Math.round(fill * 100);
  const turnIn = (stats.inputTokens || 0) + (stats.cacheReadInputTokens || 0) + (stats.cacheCreationInputTokens || 0);

  const rows = [
    [t("ai.usageContext"), stats.contextWindow ? `${formatTokens(used)} / ${formatTokens(stats.contextWindow)} (${pct}%)` : formatTokens(used)],
    [t("ai.usageLastTurn"), `↑${formatTokens(turnIn)} ↓${formatTokens(stats.outputTokens)}`],
    [t("ai.usageCache"), `${formatTokens(stats.cacheReadInputTokens)} ${t("ai.usageCacheRead")} · ${formatTokens(stats.cacheCreationInputTokens)} ${t("ai.usageCacheWrite")}`],
    stats.sessionTurns > 0 && [t("ai.usageSession", { n: stats.sessionTurns }), `↑${formatTokens(stats.sessionInputTokens)} ↓${formatTokens(stats.sessionOutputTokens)}`],
    stats.lastApiMs > 0 && [t("ai.usageApiTime"), `${(stats.lastApiMs / 1000).toFixed(1)}s`],
    stats.totalCost > 0 && [t("ai.usageCost"), `$${stats.totalCost.toFixed(2)}`],
    model && [t("ai.usageModel"), model]
  ].filter(Boolean);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => { vibrate(); setOpen((v) => !v); }}
        className="hover:text-text flex items-center gap-1 transition-colors"
        title={t("ai.usageTitle")}
      >
        {pct !== null && (
          <span className="w-8 h-1.5 rounded-full bg-surface-3 overflow-hidden">
            <span className="block h-full rounded-full" style={{ width: `${Math.max(pct, 3)}%`, background: fillColor(fill) }} />
          </span>
        )}
        <span>{pct !== null ? `${pct}%` : formatTokens(used)}</span>
      </button>
      {open && (
        <div className="absolute right-0 bottom-[calc(100%+6px)] min-w-[220px] max-w-[80vw] bg-surface border border-border-subtle rounded-brand shadow-xl z-50 p-2 text-[11px] font-mono">
          <div className="px-1 pb-1 mb-1 text-[10px] text-text-muted uppercase tracking-wider border-b border-border-subtle">{t("ai.usageTitle")}</div>
          {rows.map(([label, value]) => (
            <div key={label} className="flex flex-col px-1 py-0.5">
              <span className="text-text-muted">{label}</span>
              <span className="text-text break-words">{value}</span>
            </div>
          ))}
          <p className="px-1 pt-1 mt-1 border-t border-border-subtle text-[10px] text-text-subtle font-sans leading-snug">{t("ai.usageNote")}</p>
          {onOpenDetails && (
            <button
              type="button"
              onClick={() => { vibrate(); setOpen(false); onOpenDetails(); }}
              className="mt-1.5 w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-[4px] bg-surface-2 hover:bg-surface-3 text-text font-sans text-[11px]"
            >
              <ChartColumn size={12} /> {t("ai.usageDetails")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
