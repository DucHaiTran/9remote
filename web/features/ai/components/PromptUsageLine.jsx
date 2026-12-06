"use client";

import { memo, useState } from "react";
import { Gauge, TriangleAlert, ChevronDown, ChevronRight } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { formatTokens } from "../lib/liveStatus";
import { cacheHitRate, percent, usd } from "../lib/usageStore";
import { TOKEN_USAGE } from "../constants";

const minutes = (ms) => Math.round(ms / 60000);
const seconds = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${Math.round(ms / 1000)}s`);

// Token use of one prompt under its reply; tap for its API calls, tools and an expired cache.
export const PromptUsageLine = memo(function PromptUsageLine({ usage }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!usage?.calls) return null;
  const fresh = (usage.input || 0) + (usage.cacheWrite || 0);
  const sep = <span className="text-text-muted/50">·</span>;

  return (
    <div className="mt-1 select-none font-mono text-[10.5px] leading-snug text-text-muted">
      <button
        type="button"
        onClick={() => { vibrate(); setOpen((v) => !v); }}
        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-left hover:text-text transition-colors"
        title={t("ai.usagePromptTitle")}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <Gauge size={11} className="shrink-0" />
        <span>↑{formatTokens(fresh)} {t("ai.usageFresh")}</span>{sep}
        <span>{formatTokens(usage.cacheRead)} cache ({percent(cacheHitRate(usage))})</span>{sep}
        <span>↓{formatTokens(usage.output)}</span>{sep}
        <span>{t("ai.usageCallsN", { n: usage.calls })}</span>{sep}
        <span className="text-text">{usd(usage.costUsd)}</span>
        {usage.savedUsd > 0 && <>{sep}<span>{t("ai.usageSavedShort", { usd: usd(usage.savedUsd) })}</span></>}
        {usage.expired && (
          <span className="flex items-center gap-0.5 text-warning">
            <TriangleAlert size={11} /> {t("ai.usageExpiredShort", { usd: usd(usage.expired.extraUsd) })}
          </span>
        )}
      </button>
      {open && (
        <div className="mt-1 ml-4 pl-2 border-l border-border-subtle flex flex-col gap-0.5">
          <span>{t("ai.usagePeakContext")}: {formatTokens(usage.peakContext)} · {t("ai.usageDuration")}: {seconds(usage.durationMs)}</span>
          <span>{t("ai.usageBreakdown")}: ↑{formatTokens(usage.input)} · cache ✎{formatTokens(usage.cacheWrite)} · cache ↺{formatTokens(usage.cacheRead)} · ↓{formatTokens(usage.output)}</span>
          {usage.subagentCalls > 0 && <span>{t("ai.usageSubagentCalls", { n: usage.subagentCalls })}</span>}
          {usage.models?.length > 0 && <span>{usage.models.join(", ")}</span>}
          {usage.expired && (
            <span className="text-warning">
              {t("ai.usageExpiredLong", { min: minutes(usage.expired.idleMs), tokens: formatTokens(usage.expired.tokens), usd: usd(usage.expired.extraUsd) })}
            </span>
          )}
          {usage.tools?.length > 0 && (
            <>
              <span className="mt-0.5 text-text-subtle uppercase tracking-wide text-[9.5px]">{t("ai.usageToolsTitle")}</span>
              {usage.tools.map((tool) => (
                <span key={tool.name}>{tool.name} ×{tool.count} · ≈{formatTokens(tool.tokens)}</span>
              ))}
            </>
          )}
          {usage.heavy?.length > 0 && usage.heavy[0].tokens > 0 && (
            <>
              <span className="mt-0.5 text-text-subtle uppercase tracking-wide text-[9.5px]">{t("ai.usageHeavyTitle")}</span>
              {usage.heavy.slice(0, TOKEN_USAGE.HEAVY_SHOWN).filter((h) => h.tokens > 0).map((h, i) => (
                <span key={i} className="truncate">≈{formatTokens(h.tokens)} · {h.name}{h.label ? ` · ${h.label}` : ""}</span>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
});
