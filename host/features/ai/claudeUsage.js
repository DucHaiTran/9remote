// Token use of a Claude conversation, per prompt, read from its transcript: every API call
// the CLI made for a prompt (assistant records carry `message.usage`), what the cache saved,
// which tool results filled the context, and a Code Mode vs normal comparison per project.
// Costs are estimates from list prices (USAGE_* in constants.js), not the bill.

import fs from "node:fs";
import path from "node:path";
import { isTypedTurn } from "./claudeTranscript.js";
import { forEachRecord, indexOf } from "./transcriptIndex.js";
import { findTranscript } from "./claudeSessionFile.js";
import {
  USAGE_INPUT_USD_PER_MTOK, USAGE_DEFAULT_FAMILY, USAGE_PRICE_FACTORS, USAGE_CACHE_TTL_MS,
  USAGE_CACHE_EXPIRED_MIN_TOKENS, USAGE_CHARS_PER_TOKEN, USAGE_HEAVY_TOOLS_MAX, USAGE_TOOL_LABEL_MAX,
  USAGE_COMPARE_MAX_FILES, USAGE_COMPARE_MAX_BYTES
} from "./constants.js";

const familyOf = (model) => Object.keys(USAGE_INPUT_USD_PER_MTOK).find((f) => String(model || "").includes(f)) || USAGE_DEFAULT_FAMILY;
const usdPerToken = (model) => USAGE_INPUT_USD_PER_MTOK[familyOf(model)] / 1e6;
const tsOf = (r) => (r?.timestamp ? Date.parse(r.timestamp) || 0 : 0);

function costOf(u, model) {
  const p = usdPerToken(model);
  return p * (u.input * USAGE_PRICE_FACTORS.input + u.cacheWrite * USAGE_PRICE_FACTORS.cacheWrite
    + u.cacheRead * USAGE_PRICE_FACTORS.cacheRead + u.output * USAGE_PRICE_FACTORS.output);
}

function textLength(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n, c) => n + (typeof c?.text === "string" ? c.text.length : c?.type === "image" ? 0 : JSON.stringify(c || "").length), 0);
}

function toolLabel(input) {
  const v = input?.file_path || input?.path || input?.command || input?.pattern || input?.description || input?.url || input?.query || "";
  return String(v).replace(/\s+/g, " ").slice(0, USAGE_TOOL_LABEL_MAX);
}

const emptyBucket = (record) => ({
  messageId: record.uuid, at: tsOf(record), endAt: tsOf(record), calls: 0, subagentCalls: 0,
  input: 0, cacheRead: 0, cacheWrite: 0, output: 0, peakContext: 0, costUsd: 0, savedUsd: 0,
  costParts: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
  expired: null, models: new Set(), tools: new Map(), heavy: [], prevAt: 0
});

// Merge one API call (its records repeat the usage; the largest of each field is the final one).
function addCall(bucket, calls, record) {
  const m = record.message;
  const id = m.id || record.uuid;
  const u = m.usage;
  const prev = calls.get(id);
  const next = {
    input: Math.max(prev?.input || 0, u.input_tokens || 0),
    cacheRead: Math.max(prev?.cacheRead || 0, u.cache_read_input_tokens || 0),
    cacheWrite: Math.max(prev?.cacheWrite || 0, u.cache_creation_input_tokens || 0),
    output: Math.max(prev?.output || 0, u.output_tokens || 0),
    model: m.model || prev?.model || "",
    sidechain: Boolean(record.isSidechain)
  };
  calls.set(id, next);
  bucket.endAt = Math.max(bucket.endAt, tsOf(record));
}

function finishBucket(bucket, calls) {
  let first = true;
  for (const c of calls.values()) {
    if (c.model === "<synthetic>") continue;
    bucket.calls += 1;
    if (c.sidechain) bucket.subagentCalls += 1;
    bucket.input += c.input;
    bucket.cacheRead += c.cacheRead;
    bucket.cacheWrite += c.cacheWrite;
    bucket.output += c.output;
    bucket.peakContext = Math.max(bucket.peakContext, c.input + c.cacheRead + c.cacheWrite);
    bucket.costUsd += costOf(c, c.model);
    for (const kind of Object.keys(bucket.costParts)) bucket.costParts[kind] += c[kind] * usdPerToken(c.model) * USAGE_PRICE_FACTORS[kind];
    bucket.savedUsd += c.cacheRead * usdPerToken(c.model) * (USAGE_PRICE_FACTORS.input - USAGE_PRICE_FACTORS.cacheRead);
    if (c.model) bucket.models.add(c.model);
    // The first call of a prompt sent after the cache's TTL writes the whole context again.
    if (first && !c.sidechain && bucket.prevAt && bucket.at - bucket.prevAt > USAGE_CACHE_TTL_MS
      && c.cacheWrite >= USAGE_CACHE_EXPIRED_MIN_TOKENS) {
      bucket.expired = {
        idleMs: bucket.at - bucket.prevAt,
        tokens: c.cacheWrite,
        extraUsd: c.cacheWrite * usdPerToken(c.model) * (USAGE_PRICE_FACTORS.cacheWrite - USAGE_PRICE_FACTORS.cacheRead)
      };
    }
    if (!c.sidechain) first = false;
  }
  const { prevAt, ...rest } = bucket;
  return {
    ...rest,
    durationMs: Math.max(0, bucket.endAt - bucket.at),
    models: [...bucket.models],
    tools: [...bucket.tools.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.tokens - a.tokens),
    heavy: bucket.heavy.sort((a, b) => b.tokens - a.tokens).slice(0, USAGE_HEAVY_TOOLS_MAX)
  };
}

/** Reads records as they come; `answer(live)` may be asked at any point. `live`: the live typed turns (null = all). */
export function createUsageReader() {
  // One bucket per typed turn, rewound ones too: which are live is only known when asked.
  const buckets = [];
  const toolUses = new Map();
  let open = null;
  let lastAt = 0;
  let codeMode = false;
  // The CLI's own running cost (cost-state), with where it was read.
  let reported = null;

  const push = (r) => {
    if (!r) return;
    if (r.type === "repl-mode" && r.replMode) codeMode = true;
    if (r.type === "cost-state" && r.totalCostUSD > 0) {
      let openCost = 0;
      if (open) for (const c of open.calls.values()) openCost += costOf(c, c.model);
      reported = { cost: r.totalCostUSD, at: buckets.length - 1, openCost };
    }
    if (r.type === "user" && isTypedTurn(r)) {
      open = { uuid: r.uuid, bucket: { ...emptyBucket(r), prevAt: lastAt }, calls: new Map() };
      buckets.push(open);
      lastAt = tsOf(r) || lastAt;
      return;
    }
    if (r.timestamp) lastAt = tsOf(r) || lastAt;
    if (!open) return;
    const { bucket, calls } = open;
    const content = r.message?.content;
    if (r.type === "assistant" && r.message?.usage) {
      addCall(bucket, calls, r);
      if (Array.isArray(content)) {
        for (const c of content) if (c?.type === "tool_use") toolUses.set(c.id, { name: c.name || "tool", label: toolLabel(c.input) });
      }
      return;
    }
    if (r.type !== "user" || !Array.isArray(content)) return;
    for (const c of content) {
      if (c?.type !== "tool_result") continue;
      const use = toolUses.get(c.tool_use_id) || { name: "tool", label: "" };
      const tokens = Math.round(textLength(c.content) / USAGE_CHARS_PER_TOKEN);
      const t = bucket.tools.get(use.name) || { count: 0, tokens: 0 };
      t.count += 1;
      t.tokens += tokens;
      bucket.tools.set(use.name, t);
      bucket.heavy.push({ name: use.name, label: use.label, tokens });
    }
  };

  const answer = (live = null) => {
    const prompts = [];
    let estimated = 0;
    buckets.forEach(({ uuid, bucket, calls }, i) => {
      if (live && !live.has(uuid)) return;
      // A copy: finishing adds the calls up, and an open turn is asked about again later.
      const p = finishBucket({ ...bucket, costParts: { ...bucket.costParts }, models: new Set(), heavy: [...bucket.heavy] }, calls);
      prompts.push(p);
      if (reported && i < reported.at) estimated += p.costUsd;
      if (reported && i === reported.at) estimated += reported.openCost;
    });
    const scale = reported && estimated > 0 ? reported.cost / estimated : 1;
    if (scale !== 1) {
      for (const p of prompts) {
        p.costUsd *= scale;
        p.savedUsd *= scale;
        for (const kind of Object.keys(p.costParts)) p.costParts[kind] *= scale;
        if (p.expired) p.expired.extraUsd *= scale;
      }
    }
    return { prompts, codeMode, calibrated: scale !== 1 };
  };
  return { push, answer };
}

/** Per-prompt usage of a parsed transcript, oldest prompt first. */
export function usageFromRecords(records, live = null) {
  const reader = createUsageReader();
  records.forEach(reader.push);
  return reader.answer(live);
}

function totalsOf(prompts) {
  const t = { prompts: prompts.length, calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0, savedUsd: 0, expiredUsd: 0, expiredCount: 0 };
  for (const p of prompts) {
    t.calls += p.calls;
    t.input += p.input;
    t.cacheRead += p.cacheRead;
    t.cacheWrite += p.cacheWrite;
    t.output += p.output;
    t.costUsd += p.costUsd;
    t.savedUsd += p.savedUsd;
    if (p.expired) { t.expiredUsd += p.expired.extraUsd; t.expiredCount += 1; }
  }
  return t;
}

/** Usage of one conversation: { prompts, totals, codeMode }, or null when it has no transcript. */
export function conversationUsage(cliSessionId) {
  const file = findTranscript(cliSessionId);
  return file ? withTotals(indexOf(file).usage()) : null;
}

const withTotals = ({ prompts, codeMode, calibrated }) => ({ prompts, totals: totalsOf(prompts), codeMode, calibrated });

// Per-file summaries for the comparison, kept while the file is unchanged.
const summaryCache = new Map();

function fileSummary(file, stat) {
  const key = `${stat.size}:${stat.mtimeMs}`;
  const hit = summaryCache.get(file);
  if (hit?.key === key) return hit.value;
  const reader = createUsageReader();
  forEachRecord(file, 0, stat.size, reader.push);
  const { prompts, codeMode } = reader.answer();
  const value = { id: path.basename(file, ".jsonl"), codeMode, updatedAt: stat.mtimeMs, ...totalsOf(prompts) };
  summaryCache.set(file, { key, value });
  return value;
}

/** Code Mode vs normal over the project's newest conversations (the dir that holds this one). */
export function compareModes(cliSessionId) {
  const file = findTranscript(cliSessionId);
  if (!file) return null;
  const dir = path.dirname(file);
  const all = fs.readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => {
      const p = path.join(dir, f);
      try { return { p, stat: fs.statSync(p) }; } catch { return null; }
    })
    .filter((f) => f && f.stat.size > 0);
  const files = all
    .filter((f) => f.stat.size <= USAGE_COMPARE_MAX_BYTES)
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .slice(0, USAGE_COMPARE_MAX_FILES);
  const sessions = files.map(({ p, stat }) => fileSummary(p, stat)).filter((s) => s.prompts > 0);
  const group = (code) => {
    const list = sessions.filter((s) => s.codeMode === code);
    const t = totalsOf([]);
    for (const s of list) for (const k of Object.keys(t)) if (typeof s[k] === "number") t[k] += s[k];
    t.prompts = list.reduce((n, s) => n + s.prompts, 0);
    return { sessions: list.length, ...t };
  };
  return { codeMode: group(true), normal: group(false), skipped: all.length - files.length };
}
