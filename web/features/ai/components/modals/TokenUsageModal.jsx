"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { ChartColumn, Wrench, Scale, RefreshCw, Loader2, TriangleAlert } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { ModalShell } from "./ModalShell";
import { formatTokens } from "../../lib/liveStatus";
import { useAiUsageStore, cacheHitRate, percent, usd } from "../../lib/usageStore";
import { TOKEN_USAGE } from "../../constants";

const TABS = [
  { id: "chart", icon: ChartColumn, labelKey: "ai.usageTabChart" },
  { id: "tools", icon: Wrench, labelKey: "ai.usageTabTools" },
  { id: "compare", icon: Scale, labelKey: "ai.usageTabCompare" }
];
const kindColor = (k) => `light-dark(${k.light}, ${k.dark})`;
const SERIES_ONE = TOKEN_USAGE.KINDS[0];

function Tile({ label, value, sub = null, warn = false }) {
  return (
    <div className="flex flex-col px-2.5 py-2 rounded-brand bg-surface-2/50 border border-border-subtle/60 min-w-0">
      <span className="text-[10px] uppercase tracking-wide text-text-subtle truncate">{label}</span>
      <span className={`text-sm font-semibold tabular-nums ${warn ? "text-warning" : "text-text"}`}>{value}</span>
      {sub && <span className="text-[10px] text-text-muted truncate">{sub}</span>}
    </div>
  );
}

// One column per prompt; `parts` gives each column's stacked values (bottom first).
function Bars({ count, parts, max, selected, onSelect, colors, label }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-[10px] text-text-subtle font-mono"><span>{label(max)}</span></div>
      <div className="overflow-x-auto custom-scrollbar">
        <div
          className="flex items-end border-b border-border-subtle/70"
          style={{ height: TOKEN_USAGE.CHART_HEIGHT_PX, gap: TOKEN_USAGE.CHART_GAP_PX, minWidth: "100%" }}
        >
          {Array.from({ length: count }, (_, i) => {
            const values = parts(i);
            const active = selected === i;
            return (
              <button
                key={i}
                type="button"
                onPointerEnter={(e) => { if (e.pointerType === "mouse") onSelect(i); }}
                onClick={() => { vibrate(); onSelect(i); }}
                className="h-full flex-1 flex flex-col-reverse justify-start outline-none"
                style={{ minWidth: 4, maxWidth: TOKEN_USAGE.CHART_BAR_MAX_PX, gap: TOKEN_USAGE.CHART_GAP_PX, opacity: selected == null || active ? 1 : 0.45 }}
                aria-label={`#${i + 1}`}
              >
                {values.map((v, k) => {
                  const h = max ? (v / max) * TOKEN_USAGE.CHART_HEIGHT_PX : 0;
                  if (h < 0.5) return null;
                  const top = values.slice(k + 1).every((x) => !max || (x / max) * TOKEN_USAGE.CHART_HEIGHT_PX < 0.5);
                  return <span key={k} className="block w-full" style={{ height: h, background: colors[k], borderRadius: top ? "4px 4px 0 0" : 0 }} />;
                })}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ChartTab({ prompts, t }) {
  const [selected, setSelected] = useState(null);
  const maxCost = Math.max(0, ...prompts.map((p) => p.costUsd));
  const maxCtx = Math.max(0, ...prompts.map((p) => p.peakContext));
  const sel = selected != null ? prompts[selected] : null;
  const kindColors = TOKEN_USAGE.KINDS.map(kindColor);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="text-xs font-semibold text-text mb-1">{t("ai.usageChartCost")}</div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 mb-1.5 text-[10.5px] text-text-muted">
          {TOKEN_USAGE.KINDS.map((k) => (
            <span key={k.id} className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-[2px]" style={{ background: kindColor(k) }} />
              {t(`ai.usageKind_${k.id}`)}
            </span>
          ))}
        </div>
        <Bars
          count={prompts.length}
          parts={(i) => TOKEN_USAGE.KINDS.map((k) => prompts[i].costParts?.[k.id] || 0)}
          max={maxCost}
          selected={selected}
          onSelect={setSelected}
          colors={kindColors}
          label={(m) => usd(m)}
        />
      </div>
      <div className="min-h-[64px] px-2.5 py-2 rounded-brand bg-surface-2/50 border border-border-subtle/60 text-[11px] font-mono text-text-muted">
        {sel ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-text">#{selected + 1} · {usd(sel.costUsd)} · {t("ai.usageCallsN", { n: sel.calls })} · {percent(cacheHitRate(sel))} cache</span>
            {TOKEN_USAGE.KINDS.map((k) => (
              <span key={k.id} className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px]" style={{ background: kindColor(k) }} />
                {t(`ai.usageKind_${k.id}`)}: {formatTokens(sel[k.id])} · {usd(sel.costParts?.[k.id])}
              </span>
            ))}
            {sel.expired && <span className="text-warning">{t("ai.usageExpiredShort", { usd: usd(sel.expired.extraUsd) })}</span>}
          </div>
        ) : <span>{t("ai.usageChartHint")}</span>}
      </div>
      <div>
        <div className="text-xs font-semibold text-text mb-1">{t("ai.usageChartContext")}</div>
        <Bars
          count={prompts.length}
          parts={(i) => [prompts[i].peakContext]}
          max={maxCtx}
          selected={selected}
          onSelect={setSelected}
          colors={[kindColor(SERIES_ONE)]}
          label={(m) => formatTokens(m)}
        />
      </div>
      {/* The same numbers as a list: readable without color, and newest first */}
      <div className="flex flex-col">
        <div className="text-xs font-semibold text-text mb-1">{t("ai.usageListTitle")}</div>
        {prompts.map((p, i) => ({ p, i })).reverse().map(({ p, i }) => (
          <button
            key={i}
            type="button"
            onClick={() => { vibrate(); setSelected(i); }}
            className={`flex items-center gap-2 px-2 py-1 rounded-[4px] text-left font-mono text-[10.5px] hover:bg-surface-2 ${selected === i ? "bg-surface-2 text-text" : "text-text-muted"}`}
          >
            <span className="w-7 text-right text-text-subtle">#{i + 1}</span>
            <span className="w-14 text-text">{usd(p.costUsd)}</span>
            <span className="flex-1 truncate">↑{formatTokens(p.input + p.cacheWrite)} · {percent(cacheHitRate(p))} cache · ↓{formatTokens(p.output)} · {t("ai.usageCallsN", { n: p.calls })}</span>
            {p.expired && <TriangleAlert size={11} className="text-warning shrink-0" />}
          </button>
        ))}
      </div>
    </div>
  );
}

function ToolsTab({ prompts, codeMode, t }) {
  const { tools, heavy } = useMemo(() => {
    const byName = new Map();
    const all = [];
    prompts.forEach((p, i) => {
      for (const tool of p.tools || []) {
        const cur = byName.get(tool.name) || { name: tool.name, count: 0, tokens: 0 };
        cur.count += tool.count;
        cur.tokens += tool.tokens;
        byName.set(tool.name, cur);
      }
      for (const h of p.heavy || []) if (h.tokens > 0) all.push({ ...h, prompt: i + 1 });
    });
    return {
      tools: [...byName.values()].sort((a, b) => b.tokens - a.tokens || b.count - a.count),
      heavy: all.sort((a, b) => b.tokens - a.tokens).slice(0, TOKEN_USAGE.HEAVY_SHOWN * 2)
    };
  }, [prompts]);
  const max = Math.max(1, ...tools.map((x) => x.tokens));
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs font-semibold text-text">{t("ai.usageToolsTitle")}</div>
      <div className="flex flex-col gap-1">
        {tools.map((tool) => (
          <div key={tool.name} className="flex flex-col gap-0.5">
            <div className="flex justify-between text-[11px] font-mono">
              <span className="text-text truncate">{tool.name} <span className="text-text-muted">×{tool.count}</span></span>
              <span className="text-text-muted tabular-nums">≈{formatTokens(tool.tokens)}</span>
            </div>
            <span className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
              <span className="block h-full rounded-full" style={{ width: `${(tool.tokens / max) * 100}%`, background: kindColor(SERIES_ONE) }} />
            </span>
          </div>
        ))}
      </div>
      <p className="text-[10.5px] text-text-subtle leading-snug">{codeMode ? t("ai.usageToolsNoteCode") : t("ai.usageToolsNote")}</p>
      {heavy.length > 0 && (
        <>
          <div className="text-xs font-semibold text-text">{t("ai.usageHeavyTitle")}</div>
          {heavy.map((h, i) => (
            <div key={i} className="text-[10.5px] font-mono text-text-muted truncate">
              <span className="text-text">≈{formatTokens(h.tokens)}</span> · #{h.prompt} · {h.name}{h.label ? ` · ${h.label}` : ""}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function ModeCard({ title, g, t }) {
  if (!g?.sessions) return (
    <div className="px-2.5 py-2 rounded-brand bg-surface-2/50 border border-border-subtle/60">
      <div className="text-xs font-semibold text-text">{title}</div>
      <div className="text-[11px] text-text-muted">{t("ai.usageCompareNone")}</div>
    </div>
  );
  const per = (n) => (g.prompts ? n / g.prompts : 0);
  const ctxPerCall = g.calls ? (g.input + g.cacheRead + g.cacheWrite) / g.calls : 0;
  const rows = [
    [t("ai.usageCompareSessions"), `${g.sessions} · ${g.prompts} prompt`],
    [t("ai.usageComparePerPrompt"), usd(per(g.costUsd))],
    [t("ai.usageCompareCallsPerPrompt"), per(g.calls).toFixed(1)],
    [t("ai.usageCompareCtxPerCall"), formatTokens(Math.round(ctxPerCall))],
    [t("ai.usageCompareOutPerPrompt"), formatTokens(Math.round(per(g.output)))],
    [t("ai.usageCacheHit"), percent(cacheHitRate(g))],
    [t("ai.usageExpiredTitle"), `${g.expiredCount} · ${usd(g.expiredUsd)}`]
  ];
  return (
    <div className="px-2.5 py-2 rounded-brand bg-surface-2/50 border border-border-subtle/60 flex flex-col gap-0.5">
      <div className="text-xs font-semibold text-text mb-0.5">{title}</div>
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-2 text-[11px]">
          <span className="text-text-muted">{k}</span>
          <span className="font-mono text-text tabular-nums">{v}</span>
        </div>
      ))}
    </div>
  );
}

function CompareTab({ getUsageCompare, t }) {
  const [state, setState] = useState({ loading: true, data: null });
  useEffect(() => {
    let live = true;
    getUsageCompare?.().then((data) => { if (live) setState({ loading: false, data }); });
    return () => { live = false; };
  }, [getUsageCompare]);
  if (state.loading) return <div className="flex items-center gap-2 py-8 justify-center text-xs text-text-muted"><Loader2 size={14} className="animate-spin" />{t("ai.usageCompareLoading")}</div>;
  if (!state.data) return <div className="py-8 text-center text-xs text-text-muted">{t("ai.usageNoData")}</div>;
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <ModeCard title="Code Mode" g={state.data.codeMode} t={t} />
        <ModeCard title={t("ai.usageCompareNormal")} g={state.data.normal} t={t} />
      </div>
      <p className="text-[10.5px] text-text-subtle leading-snug">{t("ai.usageCompareNote", { skipped: state.data.skipped || 0 })}</p>
    </div>
  );
}

// The chat's token use from its transcript: totals, a per-prompt chart, tools, Code Mode vs normal.
export const TokenUsageModal = memo(function TokenUsageModal({ sessionId, onRefresh, getUsageCompare, onClose }) {
  const { t } = useI18n();
  const usage = useAiUsageStore((s) => s.bySession[sessionId]);
  const [tab, setTab] = useState("chart");
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => { onRefresh?.(); }, [onRefresh]);
  const prompts = usage?.prompts || [];
  const tot = usage?.totals;

  const refresh = async () => {
    vibrate();
    setRefreshing(true);
    await onRefresh?.();
    setRefreshing(false);
  };

  return (
    <ModalShell
      icon={<ChartColumn size={14} />}
      title={t("ai.usageTitle")}
      subtitle={usage ? `${usage.codeMode ? "Code Mode" : t("ai.usageCompareNormal")} · ${t(usage.calibrated ? "ai.usageCalibrated" : "ai.usageEstimated")}` : null}
      maxWidth="max-w-2xl"
      onClose={onClose}
      actions={(
        <button type="button" onClick={refresh} className="p-1.5 rounded-[4px] text-text-muted hover:text-text hover:bg-surface-2" title={t("ai.usageRefresh")}>
          <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
        </button>
      )}
    >
      <div className="p-3 flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-3">
        {!usage ? (
          <div className="py-10 text-center text-xs text-text-muted">{t("ai.usageNoData")}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <Tile label={t("ai.usageCost")} value={usd(tot.costUsd)} sub={t("ai.usagePerPrompt", { usd: usd(tot.prompts ? tot.costUsd / tot.prompts : 0) })} />
              <Tile label={t("ai.usageSavedTitle")} value={usd(tot.savedUsd)} sub={t("ai.usageSavedSub")} />
              <Tile label={t("ai.usageCacheHit")} value={percent(cacheHitRate(tot))} sub={`${formatTokens(tot.cacheRead)} cache`} />
              <Tile label="Prompts" value={tot.prompts} sub={t("ai.usageCallsPerPrompt", { n: (tot.prompts ? tot.calls / tot.prompts : 0).toFixed(1) })} />
              <Tile label={t("ai.usageOutput")} value={formatTokens(tot.output)} sub={`↑${formatTokens(tot.input + tot.cacheWrite)} ${t("ai.usageFresh")}`} />
              <Tile label={t("ai.usageExpiredTitle")} value={tot.expiredCount ? usd(tot.expiredUsd) : "0"} sub={t("ai.usageExpiredSub", { n: tot.expiredCount })} warn={tot.expiredCount > 0} />
            </div>
            <div role="tablist" className="flex gap-1 border-b border-border-subtle">
              {TABS.map((x) => {
                const IconC = x.icon;
                return (
                  <button
                    key={x.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === x.id}
                    onClick={() => { vibrate(); setTab(x.id); }}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs border-b-2 -mb-px transition-colors ${tab === x.id ? "border-brand-500 text-text" : "border-transparent text-text-muted hover:text-text"}`}
                  >
                    <IconC size={12} /> {t(x.labelKey)}
                  </button>
                );
              })}
            </div>
            {tab === "chart" && <ChartTab prompts={prompts} t={t} />}
            {tab === "tools" && <ToolsTab prompts={prompts} codeMode={usage.codeMode} t={t} />}
            {tab === "compare" && <CompareTab getUsageCompare={getUsageCompare} t={t} />}
          </>
        )}
      </div>
    </ModalShell>
  );
});
