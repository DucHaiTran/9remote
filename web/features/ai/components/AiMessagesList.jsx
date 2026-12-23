"use client";

import { memo, useRef, useEffect, useLayoutEffect, useState, useCallback, useMemo } from "react";
import { flushSync } from "react-dom";
import { useAiStore } from "@/shared/stores/aiStore";
import { useConnectionStore } from "@/shared/stores/connectionStore";
import { useLiveSessionIds } from "@/shared/transport/hostConn";
import { MessageBubble } from "./MessageBubble";
import { AiTurn } from "./AiTurn";
import { ENGINE_INFO, STARTER_PROMPTS, RECENT_IMAGE_TURNS, PROMPT_OUTLINE, TOKEN_USAGE } from "../constants";
import { promptEntries, mergeOutline } from "../lib/promptOutline";
import { PromptOutlineModal } from "./PromptOutline";
import { PromptUsageLine } from "./PromptUsageLine";
import { placeScrollTop, readPlace, savePlace, savedPlace } from "../lib/listPlace";
import { useAiUsageStore, promptUsageFromEnd } from "../lib/usageStore";
import { ArrowDown, Check, Loader2, Pencil, History, Trash2 } from "@/shared/components/ui/Icon";
import { useConversationDelete, openDeleteTarget } from "@/features/terminal/hooks/useConversationDelete";
import { describeLive, estimateTurnTokens, countTurnChanges, formatTokens } from "../lib/liveStatus";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { termLog } from "@/shared/utils/termLog";
import { agentIconUrl, AGENT_ICON_CLS } from "@/features/terminal/constants/agentCli";
import { useWorkspaceGit } from "@/features/terminal/hooks/useWorkspaceGit";
import { OPEN_SESSION_EVENT } from "@/features/terminal/constants/terminalConfig";
import { shortenHomePath } from "@/features/terminal/lib/workspaceGrouping";
import { PAGE_BUDGET_BYTES, MAX_MOUNTED_BYTES, MAX_AUTO_PAGES, windowTop, opensMidTurn, estimateMessageBytes } from "../lib/messageWindow";
import { groupTurns, mountIndex, nextMountIndex } from "../lib/mountSteps";
import { anchorFrom, anchorNodes, anchoredScrollTop, AT_BOTTOM_PX } from "../lib/scrollAnchor";
import { formatMegabytes, formatUsd } from "@/shared/utils/formatters";
import SessionIdLine from "@/shared/components/ui/SessionIdLine";

const EMPTY_MESSAGES = [];
// Ring on the prompt bubble an outline jump landed on.
const JUMP_FLASH_CLS = ["ring-2", "ring-brand-500/60", "rounded-brand"];

const scrollBox = (el, nodeTop) => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, nodeTop });

// Content coordinates survive correction; offsetTop is vulnerable to positioned ancestors.
const contentTop = (el, node) => node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;

const RECENT_SESSIONS = 8;
const LOAD_MORE_THRESHOLD_PX = 120;
// Cooldown prevents back-to-back page fetches when collapsed turns leave scrollTop under threshold.
const PAGE_COOLDOWN_MS = 300;

// Throttle interval for following streaming text growth; one catch-up per window, no per-chunk spam.
const SCROLL_FOLLOW_THROTTLE_MS = 150;
// A scroll within this long after a wheel/touch/key/pointer input is the reader's own.
const USER_SCROLL_INTENT_MS = 1000;
// Poll limit while waiting for engine to make conversation rewindable.
const REWIND_ASKS_MAX = 6;

const pad2 = (n) => String(n).padStart(2, "0");

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${pad2(s)}s`;
  if (m > 0) return `${m}m ${pad2(s)}s`;
  return `${s}s`;
}

// Tokens per second over the last TOKEN_USAGE.LIVE_RATE_WINDOW_MS of samples (mutates `samples`).
function liveRate(samples, now, tokens) {
  const last = samples[samples.length - 1];
  if (!last || last.tokens !== tokens || now - last.at >= 1000) samples.push({ at: now, tokens });
  while (samples.length > 2 && now - samples[0].at > TOKEN_USAGE.LIVE_RATE_WINDOW_MS) samples.shift();
  const first = samples[0];
  const span = now - first.at;
  if (span < TOKEN_USAGE.LIVE_RATE_MIN_SPAN_MS) return 0;
  return Math.max(0, (tokens - first.tokens) / (span / 1000));
}

function tokenReadout(outputTokens) {
  if (!outputTokens) return null;
  return (
    <>
      <span className="text-text-muted/60"> · </span>
      {formatTokens(outputTokens)} tokens
    </>
  );
}

function changeReadout({ added, removed }) {
  if (!added && !removed) return null;
  return (
    <>
      <span className="text-text-muted/60"> · </span>
      {added > 0 && <span className="text-success">+{added}</span>}
      {added > 0 && removed > 0 && " "}
      {removed > 0 && <span className="text-danger">−{removed}</span>}
    </>
  );
}

// Shown during rebuild so fresh chat state is not shown before the host answers.
const AiLoadingState = memo(function AiLoadingState({ engine = "claude", failed = false, onRetry }) {
  const engineMeta = ENGINE_INFO[engine] || ENGINE_INFO.claude;
  if (failed) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-center p-6 select-none">
        <span className="font-mono text-[12px] text-danger">Couldn&apos;t load this conversation</span>
        <span className="text-[11px] font-mono text-text-muted/70">{engineMeta.label}</span>
        <button
          type="button"
          onClick={() => { vibrate(); onRetry?.(); }}
          className="px-3 py-1.5 rounded-brand text-[11px] font-mono text-text bg-surface-2 hover:bg-surface-3 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }
  return (
    <div className="h-full flex flex-col items-center justify-center gap-3 text-center p-6 select-none">
      <Loader2 size={20} className="animate-spin text-brand-500" />
      <span className="ai-sheen-text font-mono text-[12px] text-text-muted">Syncing…</span>
      <span className="text-[11px] font-mono text-text-muted/70">{engineMeta.label}</span>
    </div>
  );
});

// Running spinner and finished summary share one row so layout does not jump.
const AiTurnStatus = memo(function AiTurnStatus({ sessionId, engine = "", hydrating = false }) {
  const isTurnRunning = useAiStore((s) => s.bySession[sessionId]?.isTurnRunning);
  const turnStartedAt = useAiStore((s) => s.bySession[sessionId]?.turnStartedAt);
  const lastTurnMs = useAiStore((s) => s.bySession[sessionId]?.lastTurnMs);
  const stats = useAiStore((s) => s.bySession[sessionId]?.stats);
  const turnBaseline = useAiStore((s) => s.bySession[sessionId]?.turnBaseline);
  const connected = useConnectionStore((s) => s.connected);
  const retryStatus = useConnectionStore((s) => s.retryStatus);
  // The whole turn, not just the last message: a tool call closes the streaming
  // segment, so reading the tail alone made the count fall back on every command.
  // One subscription serves both — the tail is read off the end of this same list.
  const turnMessages = useAiStore((s) => s.bySession[sessionId]?.messages) || EMPTY_MESSAGES;
  const lastMsg = turnMessages[turnMessages.length - 1] || null;

  // The host reports a session-running total; the line shows only this turn's share.
  const turnOutput = Math.max(0, (stats?.outputTokens || 0) - (turnBaseline?.outputTokens || 0));

  const [now, setNow] = useState(Date.now());
  // Output speed over the last few seconds, sampled on the clock tick from the store.
  const [rate, setRate] = useState(0);

  useEffect(() => {
    if (!isTurnRunning) return;
    setNow(Date.now());
    const samples = [];
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      const s = useAiStore.getState().bySession[sessionId];
      const tokens = Math.max(0, (s?.stats?.outputTokens || 0) - (s?.turnBaseline?.outputTokens || 0))
        + estimateTurnTokens(s?.messages || EMPTY_MESSAGES);
      setRate(liveRate(samples, at, tokens));
    }, 1000);
    return () => { clearInterval(timer); setRate(0); };
  }, [isTurnRunning, sessionId]);

  // Freeze summary against the live clock so resumed panes continue from host values.
  const [finished, setFinished] = useState(null);
  const prevRunningRef = useRef(isTurnRunning);
  useEffect(() => {
    if (prevRunningRef.current && !isTurnRunning && turnStartedAt) {
      // Prefer host duration over local elapsed time in case of mid-turn joins.
      setFinished({
        ms: lastTurnMs || Date.now() - turnStartedAt,
        outputTokens: turnOutput,
        changes: countTurnChanges(turnMessages)
      });
    }
    if (isTurnRunning) setFinished(null);
    prevRunningRef.current = isTurnRunning;
    // Guard on falling edge keeps streaming re-renders from re-freezing summary.
  }, [isTurnRunning, turnStartedAt, lastTurnMs, turnOutput, turnMessages]);

  // For panes mounted after turn ended, host lastTurnMs is the only timing record.
  const reopened = useMemo(
    () => (!finished && !isTurnRunning && lastTurnMs
      ? { ms: lastTurnMs, outputTokens: 0, changes: countTurnChanges(turnMessages) }
      : null),
    [finished, isTurnRunning, lastTurnMs, turnMessages]
  );
  const summary = finished || reopened;

  if (!isTurnRunning && !summary) return null;

  if (!isTurnRunning) {
    return (
      <div className="flex items-center gap-2 py-1 select-none text-xs text-text-muted">
        <Check size={14} className="text-emerald-400 shrink-0" />
        {/* Counts sit outside truncating span so ellipsis does not hide them */}
        <span className="flex items-center min-w-0 font-mono text-[11px]">
          <span className="truncate">
            Worked for <span className="text-text">{formatDuration(summary.ms)}</span>
          </span>
          <span className="shrink-0">
            {changeReadout(summary.changes)}
            {tokenReadout(summary.outputTokens)}
          </span>
        </span>
      </div>
    );
  }

  const activeTool = lastMsg?.tools?.find((t) => t.status === "running");
  // Live count estimates un-reported tokens until turn_complete.
  const liveOutput = turnOutput + estimateTurnTokens(turnMessages);
  const live = describeLive({ connected, hydrating, retryStatus, activeTool, engine, lastMsg });

  return (
    <div className="flex items-center gap-2 py-1 select-none text-xs text-text-muted">
      {live.tone === "alert" ? (
        <span className="w-2 h-2 rounded-full bg-danger animate-pulse shrink-0" />
      ) : (
        <Loader2 size={13} className="animate-spin text-brand-500 shrink-0" />
      )}
      {/* background-clip: text re-anchors per element; keep children unnested */}
      <span className="flex items-center min-w-0 font-mono text-[11px]">
        <span className="truncate">
          <span className={`ai-sheen-text${live.tone === "alert" ? " !text-danger" : ""}`}>{live.verb}…</span>
          {live.detail && <span className="text-text-subtle"> {live.detail}</span>}
          <span className="text-text-muted/60"> · </span>
          {formatDuration(now - (turnStartedAt || now))}
        </span>
        <span className="shrink-0">
          {tokenReadout(liveOutput)}
          {rate > 0 && <><span className="text-text-muted/60"> · </span>{Math.round(rate)} tok/s</>}
        </span>
      </span>
    </div>
  );
});

function relativeAge(ms) {
  if (!ms) return "";
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

// Mounted only for empty chats so git/session polls do not run during active turns.
const AiEmptyState = memo(function AiEmptyState({ engine, engineMeta, workspacePath, bus = null, fileBus, onSendPrompt, onOpenResume }) {
  const { t } = useI18n();
  const [recent, setRecent] = useState([]);
  const [homedir, setHomedir] = useState(null);
  // Same open-tag guard as SessionsModal: only a session that exists counts.
  const liveSessionIds = useLiveSessionIds();
  const git = useWorkspaceGit(workspacePath, fileBus, { enabled: Boolean(workspacePath) });
  const convDelete = useConversationDelete();
  // A row a tab is running goes through that tab (two confirms); any other is deleted from disk.
  const handleDelete = (row, openId) => {
    if (openId) return convDelete.requestOpenDelete(openDeleteTarget(openId, row.agent));
    convDelete.requestPlainDelete(row, () => {
      setRecent((list) => list.filter((s) => !(s.agent === row.agent && s.sessionId === row.sessionId)));
      bus?.emit?.("deleteAgentSession", { agent: row.agent, sessionId: row.sessionId, cwd: workspacePath });
    });
  };

  useEffect(() => {
    if (!workspacePath) return;
    let live = true;
    fileBus?.getSystemInfo?.().then((res) => { if (live && res?.success) setHomedir(res.homedir || null); }).catch(() => {});
    return () => { live = false; };
  }, [fileBus, workspacePath]);

  useEffect(() => {
    if (!workspacePath) return;
    let live = true;
    if (!bus?.emit) return;
    bus.emit("getAgentSessions", { cwd: workspacePath }, (res) => {
      if (!live) return;
      const rows = Array.isArray(res?.sessions) ? res.sessions : [];
      // Another engine's transcript is unreadable to this CLI, so it is not offered.
      setRecent(rows.filter((r) => !engine || r.agent === engine).slice(0, RECENT_SESSIONS));
    });
    return () => { live = false; };
  }, [workspacePath, engine]);

  const dirLabel = workspacePath ? shortenHomePath(workspacePath, homedir) : "";

  return (
    <div className="h-full flex flex-col items-center justify-center text-center p-6 select-none overflow-y-auto custom-scrollbar">
      <div
        className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 shadow-md border border-border-subtle/40 backdrop-blur-sm shrink-0"
        style={{ backgroundColor: `${engineMeta.color}15` }}
      >
        <img
          src={agentIconUrl(`${engine}-ui`)}
          alt={engineMeta.label}
          className={`w-7 h-7 object-contain ${AGENT_ICON_CLS}`}
        />
      </div>
      <h3 className="text-base font-semibold text-text mb-1">{engineMeta.label}</h3>

      {dirLabel && (
        <div className="flex items-center justify-center gap-2 mb-3 text-[11px] font-mono text-text-muted" title={workspacePath}>
          <span className="truncate max-w-[220px]">{dirLabel}</span>
          {git.branch && (
            <>
              <span className="text-text-muted/50">·</span>
              <span className="truncate max-w-[140px]">{git.branch}</span>
              {git.dirty && <span className="text-amber-400" title={`${git.changedCount} changed`}>●{git.changedCount}</span>}
            </>
          )}
        </div>
      )}

      {convDelete.dialogs}
      {recent.length > 0 && (
        <div className="w-full max-w-md mb-4 text-left">
          <div className="flex items-center gap-1.5 mb-1.5 px-1 text-[10px] uppercase tracking-wide text-text-muted">
            <History size={11} />
            <span>Recent in this project</span>
          </div>
          <div className="max-h-[38vh] overflow-y-auto custom-scrollbar rounded-brand border border-border-subtle bg-surface-2/30">
            {recent.map((row) => {
              // If session is already open in a terminal, switch to it instead of resuming.
              const isOpen = !!row.openSessionId && liveSessionIds.has(row.openSessionId);
              const onPick = () => {
                if (isOpen) window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: { sessionId: row.openSessionId } }));
                else onOpenResume?.(row);
              };
              return (
                <div
                  key={`${row.agent}:${row.sessionId}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => { vibrate(); onPick(); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { vibrate(); onPick(); } }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left cursor-pointer border-b border-border-subtle/50 last:border-b-0 hover:bg-surface-2 transition-colors"
                  title={isOpen ? t("agentHistory.openNow") : undefined}
                >
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className={`truncate text-[11px] ${isOpen ? "text-text font-medium" : "text-text-muted"}`}>
                      {row.title || "Untitled conversation"}
                    </span>
                    <SessionIdLine
                      id={row.sessionId}
                      at={row.updatedAt}
                    startedAt={row.startedAt}
                      meta={<>
                        {relativeAge(row.updatedAt)}
                        {row.size > 0 && ` · ${formatMegabytes(row.size)}`}
                        {row.cost > 0 && ` · ${formatUsd(row.cost)}`}
                      </>}
                    />
                  </span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleDelete(row, isOpen ? row.openSessionId : null); }}
                    className={`shrink-0 p-1 rounded-[4px] transition-colors hover:bg-danger/10 hover:text-danger ${isOpen ? "text-danger" : "text-text-subtle"}`}
                    title={isOpen ? t("sessions.deleteHistoryClose") : t("agentHistory.delete")}
                    aria-label={t("agentHistory.delete")}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
          {recent.length >= RECENT_SESSIONS && (
            <button
              type="button"
              onClick={() => { vibrate(); onOpenResume?.(); }}
              className="mt-1.5 px-1 text-[10px] font-mono text-text-muted hover:text-text transition-colors"
            >
              All conversations →
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2 max-w-md shrink-0">
        {STARTER_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onSendPrompt?.(prompt)}
            className="px-2.5 py-1 rounded-full bg-surface-2 hover:bg-surface-3 text-[11px] text-text font-mono border border-border-subtle transition-colors"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
});

export const AiMessagesList = memo(function AiMessagesList({
  sessionId,
  engine = "claude",
  workspacePath = "",
  bus = null,
  fileBus = null,
  onSendPrompt,
  onResolvePermission,
  hasOlder = false,
  onLoadOlder,
  onRewind,
  onPreviewRewind,
  onCutLocal,
  onListRewindPoints,
  onFork = null,
  onOpenResume,
  hydrating = false,
  synced = true,
  hydrateFailed = false,
  onReload,
  outlineOpen = false,
  onCloseOutline = null,
  onPromptText = null,
  onOpenUsage = null,
  onOutlineCount = null
}) {
  const scrollRef = useRef(null);
  // Sentinel at top of window triggers paging on resize/paint in addition to scroll.
  const sentinelRef = useRef(null);
  const isAtBottomRef = useRef(true);
  const scrollTimerRef = useRef(null);
  const followTimerRef = useRef(null);
  // The page being mounted was asked for by the pane itself, not by the reader.
  const autoFillRef = useRef(false);
  // Pending scroll correction armed before each mount step, applied in useLayoutEffect.
  const anchorRef = useRef(null);
  // Timestamp of last page fetch for cooldown gating.
  const pageAtRef = useRef(0);
  // Last offset seen while the list had a box, plus the log it belonged to. A hidden pane
  // reads 0 and WebKit drops the offset, so this is what a shown pane restores.
  const lastScrollRef = useRef({ top: 0, atBottom: true, key: "" });
  // Latest structure key, readable from the resize callback without re-arming it.
  const structureKeyRef = useRef("");
  // Set while the list has no box. The engine's own reset scroll event lands after the
  // box is back but before the resize callback — it must not overwrite the saved place.
  const wasHiddenRef = useRef(false);
  // The reader's at-bottom verdict for the list that was on screen before this one.
  // A hydrate rebuilds every id, and the teardown's clamp to top reads as "the reader
  // left the bottom" — so the verdict rides here across the rebuild instead of
  // trusting the live flag the clamp scrambled. The reader's own scrolls update it.
  const prevTailRef = useRef({ id: null, pinned: true });
  // Last wheel/touch/key/pointer input on the list: tells the reader's scrolls from ours.
  const userInputAtRef = useRef(0);
  // Offset the reader last scrolled to themselves — a rebuild's clamp to 0 never writes it.
  const userTopRef = useRef(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [place] = useState(() => savedPlace(sessionId));
  const [visibleBytes, setVisibleBytes] = useState(place?.visibleBytes ?? PAGE_BUDGET_BYTES);
  // The mounted window's top, kept across renders so appends never move it: recomputing it
  // from the newest message each render slid it down, hiding turns already shown.
  const [topId, setTopId] = useState(place?.topId ?? null);
  // While a page of older messages is mounted step by step, the message the list starts at.
  const [fillId, setFillId] = useState(null);
  // How many open-time pages this session has already pulled, and for which session — a
  // pane repointed at another chat starts its budget over.
  const autoPagedRef = useRef({ sessionId: null, n: 0 });

  const messages = useAiStore((s) => s.bySession[sessionId]?.messages) || EMPTY_MESSAGES;
  const engineMeta = ENGINE_INFO[engine] || ENGINE_INFO.claude;

  // Reset window state when switching sessions.
  const windowSessionRef = useRef(sessionId);
  useEffect(() => {
    if (windowSessionRef.current === sessionId) return;
    windowSessionRef.current = sessionId;
    setVisibleBytes(PAGE_BUDGET_BYTES);
    setTopId(null);
    setFillId(null);
    anchorRef.current = null;
  }, [sessionId]);

  // Derived in render so hydrated messages mount with correct slice on first frame.
  const { id: nextTopId, index: hiddenCount } = useMemo(
    () => windowTop(topId, messages, visibleBytes, MAX_MOUNTED_BYTES),
    [topId, messages, visibleBytes]
  );
  useEffect(() => { setTopId(nextTopId); }, [nextTopId]);

  const mountedFrom = mountIndex(messages, fillId, hiddenCount);
  const filling = mountedFrom > hiddenCount;
  const visibleMessages = useMemo(() => (mountedFrom > 0 ? messages.slice(mountedFrom) : messages), [messages, mountedFrom]);

  // Poll rewind capability on prompt count change until engine writes transcript.
  const [rewind, setRewind] = useState(null);
  const rewindAsksRef = useRef(0);
  // Fresh poll state per session — a carried-over answer or counter hid the edit button for good.
  // A list the host never answered (no bus yet, a dropped frame) is asked again a little later —
  // left alone it hid edit/fork, and the prompt list, until the next prompt.
  const [rewindRetry, setRewindRetry] = useState(0);
  useEffect(() => { setRewind(null); setRewindRetry(0); rewindAsksRef.current = 0; }, [sessionId]);
  const promptCount = useMemo(() => messages.filter((m) => m.role === "user").length, [messages]);
  useEffect(() => {
    // Claude always can; its list is a read of the whole transcript, left for when someone opens it.
    if (engine === "claude" || rewind?.ok || rewind?.supported === false) return;
    if (rewindAsksRef.current >= REWIND_ASKS_MAX) return;
    let live = true;
    let retryTimer = null;
    onListRewindPoints?.()
      .then((r) => {
        if (!live) return;
        if (!r) {
          if (rewindRetry < PROMPT_OUTLINE.LIST_RETRIES) retryTimer = setTimeout(() => setRewindRetry((n) => n + 1), PROMPT_OUTLINE.LIST_RETRY_MS);
          return;
        }
        // Count answered asks only — canceled or timed-out asks must not burn the budget.
        rewindAsksRef.current += 1;
        setRewind(r);
      })
      .catch(() => {});
    return () => { live = false; clearTimeout(retryTimer); };
  }, [onListRewindPoints, engine, sessionId, promptCount, rewind?.ok, rewind?.supported, rewindRetry]);

  const canRewind = engine === "claude" || Boolean(rewind?.ok);
  const usage = useAiUsageStore((s) => s.bySession[sessionId]);

  // Turn index counted from thread end so host and client agree regardless of paging.
  const rewindIndex = useMemo(() => {
    const out = new Map();
    let n = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      out.set(messages[i].id, n++);
    }
    return out;
  }, [messages]);

  // Outline: every prompt of the conversation — the host's list from the transcript, joined
  // with the loaded tail (a long agentic chat often loads one prompt) — and the one being read.
  const [outlinePoints, setOutlinePoints] = useState([]);
  const firstMessageId = messages[0]?.id ?? null;
  const [pointsAsk, setPointsAsk] = useState(0);
  const pointsTriesRef = useRef(0);
  useEffect(() => {
    if (!synced || !onListRewindPoints || (engine === "claude" && !outlineOpen)) return;
    let live = true;
    let retryTimer = null;
    onListRewindPoints().then((r) => {
      if (!live) return;
      if (!r && pointsTriesRef.current < PROMPT_OUTLINE.LIST_RETRIES) {
        pointsTriesRef.current += 1;
        retryTimer = setTimeout(() => setPointsAsk((n) => n + 1), PROMPT_OUTLINE.LIST_RETRY_MS);
        return;
      }
      pointsTriesRef.current = 0;
      if (r) setOutlinePoints(r.points || []);
    }).catch(() => {});
    return () => { live = false; clearTimeout(retryTimer); };
    // `outlineOpen`: opening the list asks the host again, so it never shows a stale or empty read.
  }, [sessionId, engine, synced, firstMessageId, onListRewindPoints, pointsAsk, outlineOpen]);
  const loadedPrompts = useMemo(() => promptEntries(messages), [messages]);
  const prompts = useMemo(() => mergeOutline(outlinePoints, loadedPrompts), [outlinePoints, loadedPrompts]);
  const promptsRef = useRef(prompts);
  const pointsRef = useRef(outlinePoints);
  useEffect(() => { promptsRef.current = prompts; pointsRef.current = outlinePoints; });
  useEffect(() => { onOutlineCount?.(prompts.length); }, [prompts.length, onOutlineCount]);
  const [activePromptId, setActivePromptId] = useState(null);
  const pendingJumpRef = useRef(null);

  const updateActivePrompt = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return;
    const line = el.getBoundingClientRect().top + PROMPT_OUTLINE.READING_INSET_PX;
    let id = null;
    for (const node of el.querySelectorAll("[data-prompt-id]")) {
      if (node.getBoundingClientRect().top > line) break;
      id = node.dataset.promptId;
    }
    // Reading inside a turn whose prompt sits above the mounted window.
    if (!id && hiddenCount > 0) {
      for (let i = hiddenCount - 1; i >= 0; i--) {
        if (messages[i].role === "user") { id = messages[i].id; break; }
      }
    }
    setActivePromptId(id);
  }, [hiddenCount, messages]);

  const scrollToPromptNode = useCallback((id, behavior) => {
    const el = scrollRef.current;
    const node = el?.querySelector(`[data-prompt-id="${CSS.escape(id)}"]`);
    if (!node) return false;
    const top = node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - PROMPT_OUTLINE.READING_INSET_PX / 2;
    isAtBottomRef.current = false;
    el.scrollTo({ top: Math.max(0, top), behavior });
    setActivePromptId(id);
    const bubble = node.firstElementChild || node;
    bubble.classList.add(...JUMP_FLASH_CLS);
    setTimeout(() => bubble.classList.remove(...JUMP_FLASH_CLS), PROMPT_OUTLINE.JUMP_FLASH_MS);
    return true;
  }, []);

  // An unloaded prompt is paged in from the host first; one loaded but above the mounted
  // window is mounted (window widened to reach it); then it is scrolled to.
  const jumpToPrompt = useCallback(async (id) => {
    const storeMessages = () => useAiStore.getState().bySession[sessionId]?.messages || EMPTY_MESSAGES;
    let targetId = id;
    if (!promptsRef.current.find((p) => p.id === id)?.loaded) {
      const pos = promptsRef.current.findIndex((p) => p.id === id);
      if (pos < 0) return;
      targetId = null;
      for (let page = 0; page < PROMPT_OUTLINE.MAX_JUMP_PAGES; page++) {
        const entry = mergeOutline(pointsRef.current, promptEntries(storeMessages()))[pos];
        if (entry?.loaded) { targetId = entry.id; break; }
        if (!(await onLoadOlder?.())) {
          // A page already in flight answers false; one more try once it has landed.
          await new Promise((r) => setTimeout(r, PROMPT_OUTLINE.JUMP_RETRY_MS));
          if (!(await onLoadOlder?.())) break;
        }
      }
      if (!targetId) return;
    }
    if (scrollToPromptNode(targetId, "smooth")) return;
    const msgs = storeMessages();
    const idx = msgs.findIndex((m) => m.id === targetId);
    if (idx < 0) return;
    let bytes = 0;
    for (let i = idx; i < msgs.length; i++) bytes += estimateMessageBytes(msgs[i]);
    pendingJumpRef.current = targetId;
    isAtBottomRef.current = false;
    setVisibleBytes((b) => Math.max(b, bytes + 1));
    setTopId(targetId);
    setFillId(null);
  }, [sessionId, onLoadOlder, scrollToPromptNode]);

  useLayoutEffect(() => {
    const id = pendingJumpRef.current;
    if (id && scrollToPromptNode(id, "auto")) pendingJumpRef.current = null;
  }, [visibleBytes, topId, hiddenCount, scrollToPromptNode]);

  const turnKeysRef = useRef(undefined);
  const { turns, keys: turnKeys } = useMemo(() => groupTurns(visibleMessages, turnKeysRef.current), [visibleMessages]);
  useLayoutEffect(() => { turnKeysRef.current = turnKeys; }, [turnKeys]);

  // Pictures are only worth their bytes in the last few turns; older ones stay text.
  const imagesFromTurn = Math.max(0, turns.length - RECENT_IMAGE_TURNS);

  // Latest list position for callbacks that outlive the render that made them.
  const fillRef = useRef(null);
  useLayoutEffect(() => { fillRef.current = { messages, mountedFrom, hiddenCount, nextTopId }; });

  // Remember what is on screen so the commit that adds messages above can put it back.
  const armAnchor = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const reading = Date.now() - userInputAtRef.current < USER_SCROLL_INTENT_MS;
    anchorRef.current = {
      ...anchorFrom(scrollBox(el, 0)),
      nodes: anchorNodes(el),
      // Reader-requested paging keeps the place; only open-time paging stays on the tail.
      atBottom: autoFillRef.current && !reading && isAtBottomRef.current
    };
  }, []);

  const handleLoadMore = useCallback(async ({ auto = false } = {}) => {
    const el = scrollRef.current;
    const now = Date.now();
    if (filling) return;
    if (!auto && now - pageAtRef.current < PAGE_COOLDOWN_MS) return;
    pageAtRef.current = now;
    const diagBefore = { hiddenCount, hasOlder, scrollTop: el?.scrollTop ?? 0, scrollHeight: el?.scrollHeight ?? 0 };
    // Expand in-RAM window first; fetch from host only when top is reached.
    let fetched = null;
    if (hiddenCount === 0 && hasOlder) fetched = await onLoadOlder?.();
    termLog("ai-page", "loadMore", { ...diagBefore, fetched });
    autoFillRef.current = auto;
    // The window widens at once, but the list keeps starting where it does now and fills upward.
    setFillId(fillRef.current?.nextTopId ?? null);
    setTopId(null);
    setVisibleBytes((b) => b + PAGE_BUDGET_BYTES);
  }, [filling, hiddenCount, hasOlder, onLoadOlder]);

  // One step per frame until the list reaches the window's top.
  useEffect(() => {
    if (!filling) return;
    const step = () => {
      const { messages: log, mountedFrom: from, hiddenCount: goal } = fillRef.current;
      armAnchor();
      // Committed inside the frame, so no scroll slips in between the reading and the correction.
      flushSync(() => setFillId(log[nextMountIndex(log, from, goal)]?.id ?? null));
    };
    // A hidden tab runs no frames, but the list must still be complete when it returns.
    if (document.hidden) {
      const timer = setTimeout(step, 0);
      return () => clearTimeout(timer);
    }
    const raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [filling, fillId, armAnchor]);

  // Apply scroll correction before paint via useLayoutEffect to prevent visible jumps.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = anchorRef.current;
    if (!el || !anchor) return;
    anchorRef.current = null;
    const kept = anchor.nodes.find((n) => n.node.isConnected);
    const target = kept || anchor.atBottom
      ? anchoredScrollTop({ ...anchor, nodeTop: kept?.nodeTop ?? 0 }, scrollBox(el, kept ? contentTop(el, kept.node) : 0))
      : null;
    if (target != null) el.scrollTop = target;
    // Sync scroll flags immediately so onScroll does not fight the corrected position.
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isAtBottomRef.current = distance < 8;
    setShowScrollBottom(distance > 140);
  }, [fillId]);

  // Auto-page older turns if initial hydrate landed mid-turn, bounded by MAX_AUTO_PAGES.
  // Each page goes out through a timeout: paging straight off the effect chained ~2 commits
  // per page into one nested-update cascade (40 pages max) that tripped React's depth guard.
  useEffect(() => {
    const paged = autoPagedRef.current;
    if (paged.sessionId !== sessionId) { paged.sessionId = sessionId; paged.n = 0; }
    if (paged.n >= MAX_AUTO_PAGES) return;
    // Wait for settled hydrate before auto-paging.
    if (hydrating || !synced) return;
    // Only auto-page if user is still at bottom to avoid fighting scroll-up.
    if (!isAtBottomRef.current) return;
    if (filling || !opensMidTurn(messages, hiddenCount, hasOlder)) return;
    const timer = setTimeout(() => {
      paged.n += 1;
      handleLoadMore({ auto: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [sessionId, messages, hiddenCount, hasOlder, hydrating, synced, filling, handleLoadMore]);

  const handleScroll = useCallback(() => {
    if (scrollTimerRef.current) return;
    scrollTimerRef.current = requestAnimationFrame(() => {
      scrollTimerRef.current = null;
      const el = scrollRef.current;
      if (!el) return;
      // A hidden pane reports zero for every scroll metric; recording that would erase the
      // place this pane has to come back to.
      if (el.clientHeight === 0) return;
      // Same for the reset scroll that follows the pane reappearing — the resize callback
      // has not restored the saved place yet.
      if (wasHiddenRef.current) return;
      const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const atBottom = distanceToBottom < 80;
      isAtBottomRef.current = atBottom;
      setShowScrollBottom(!atBottom && distanceToBottom > 140);
      lastScrollRef.current = { top: el.scrollTop, atBottom, key: structureKeyRef.current };
      // Reading up while a hydrate is still on its way: the rebuild must not pull back down.
      if (Date.now() - userInputAtRef.current < USER_SCROLL_INTENT_MS) {
        prevTailRef.current = { ...prevTailRef.current, pinned: atBottom };
        userTopRef.current = atBottom ? null : el.scrollTop;
      }
      updateActivePrompt();
      if (el.scrollTop < LOAD_MORE_THRESHOLD_PX && (hiddenCount > 0 || hasOlder)) {
        handleLoadMore();
      }
    });
  }, [handleLoadMore, hiddenCount, hasOlder, updateActivePrompt]);

  // New prompts and rebuilt logs move the reading line without a scroll event.
  useEffect(() => {
    const raf = requestAnimationFrame(updateActivePrompt);
    return () => cancelAnimationFrame(raf);
  }, [prompts.length, hiddenCount, updateActivePrompt]);

  // IntersectionObserver triggers loadMore when sentinel enters threshold while not at bottom.
  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isAtBottomRef.current) {
          handleLoadMore();
        }
      },
      { root, rootMargin: `${LOAD_MORE_THRESHOLD_PX}px` }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [handleLoadMore]);

  // Auto-scroll triggers on new message structure, not on every streaming token.
  const structureKey = useMemo(
    () => messages.map((m) => `${m.id}:${m.thinking ? 1 : 0}:${m.content ? 1 : 0}:${m.tools?.length || 0}:${m.diffs?.length || 0}:${m.permission ? 1 : 0}`).join("|"),
    [messages]
  );

  // Layout effect: the resize callback must read the key of the log it is looking at.
  useLayoutEffect(() => { structureKeyRef.current = structureKey; }, [structureKey]);

  // A list taken down while its reader was up in the thread is drawn again at that turn.
  const windowRef = useRef(null);
  useLayoutEffect(() => { windowRef.current = { visibleBytes, topId: nextTopId }; });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (place && !place.atBottom) {
      const top = placeScrollTop(el, place);
      if (top != null) {
        el.scrollTop = top;
        isAtBottomRef.current = false;
        userTopRef.current = el.scrollTop;
        prevTailRef.current = { id: null, pinned: false };
        setShowScrollBottom(true);
      }
    }
    return () => {
      if (el.clientHeight > 0) savePlace(sessionId, { ...windowRef.current, atBottom: isAtBottomRef.current, ...readPlace(el) });
    };
  }, [sessionId, place]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const mark = () => { userInputAtRef.current = Date.now(); };
    const events = ["wheel", "touchstart", "touchmove", "pointerdown", "keydown"];
    events.forEach((type) => el.addEventListener(type, mark, { passive: true }));
    return () => events.forEach((type) => el.removeEventListener(type, mark));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    const prev = prevTailRef.current;
    // The key's segments are the id list (ids carry no ":" or "|"), so the tail id
    // and the survival check read the string this effect already depends on.
    const lastId = structureKey ? structureKey.split("|").pop().split(":")[0] : null;
    if (!lastId) {
      // An empty list is a teardown in flight — keep the verdict for what returns.
      prevTailRef.current = { id: null, pinned: prev.pinned };
      return;
    }
    // Wholesale rebuild: every id renumbered (hydrate/refresh), or content back from
    // empty. The scroll the teardown caused is not the reader's — re-pin the tail.
    // A scroll the reader made in the last moment may not have reached handleScroll yet.
    const readingUp = el && Date.now() - userInputAtRef.current < USER_SCROLL_INTENT_MS
      && el.scrollHeight - el.scrollTop - el.clientHeight >= AT_BOTTOM_PX;
    if (readingUp) userTopRef.current = el.scrollTop;
    const replaced = prev.pinned && !readingUp && (prev.id == null || !structureKey.includes(`${prev.id}:`));
    prevTailRef.current = { id: lastId, pinned: replaced || isAtBottomRef.current };
    if (!el) return;
    // A rebuild under a reader who scrolled up: put them back where they were reading.
    if (prev.id != null && (!prev.pinned || readingUp) && !structureKey.includes(`${prev.id}:`) && userTopRef.current != null) {
      el.scrollTop = Math.min(userTopRef.current, el.scrollHeight - el.clientHeight);
      return;
    }
    if (!replaced && !isAtBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
    if (replaced) {
      isAtBottomRef.current = true;
      setShowScrollBottom(false);
    }
  }, [structureKey]);

  // Streaming text grows in place without changing structure; throttled catch-up, only when pinned at bottom.
  const contentLength = useMemo(
    () => messages.reduce((sum, m) => sum + (m.content?.length || 0), 0),
    [messages]
  );

  useEffect(() => {
    if (!isAtBottomRef.current) return;
    if (followTimerRef.current) return;
    // Trailing fire reads the freshest scrollHeight, so continuous streams keep reaching the live bottom.
    followTimerRef.current = setTimeout(() => {
      followTimerRef.current = null;
      const el = scrollRef.current;
      if (el && isAtBottomRef.current) el.scrollTop = el.scrollHeight;
    }, SCROLL_FOLLOW_THROTTLE_MS);
  }, [contentLength]);

  useEffect(() => () => { if (followTimerRef.current) clearTimeout(followTimerRef.current); }, []);

  // Re-pin to bottom on container resize (e.g. keyboard) if already at bottom, and give a
  // pane that was hidden its place back: WebKit drops the offset when the box goes away,
  // Chromium keeps it. Restore only when the offset really came back as 0 over a log that
  // did not change meanwhile — never over content that moved under the reader.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === 0) {
        wasHiddenRef.current = true;
        return;
      }
      const saved = lastScrollRef.current;
      // A reader who was at the bottom stays at the bottom (below); only a detached one
      // needs the lost offset back.
      if (saved.top > AT_BOTTOM_PX && !saved.atBottom && el.scrollTop === 0 && saved.key === structureKeyRef.current) {
        el.scrollTop = Math.min(saved.top, el.scrollHeight - el.clientHeight);
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        isAtBottomRef.current = distance < AT_BOTTOM_PX;
        setShowScrollBottom(distance > 140);
      }
      wasHiddenRef.current = false;
      if (!isAtBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scrollToBottom = useCallback(() => {
    vibrate();
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    isAtBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  // Older turns render collapsed to keep mounted DOM light.
  // A message can keep its live flag past the turn (a replay window cut before its
  // turn_complete), so the caret follows the turn the pane is actually running.
  const turnRunning = useAiStore((s) => Boolean(s.bySession[sessionId]?.isTurnRunning));
  // Only the newest turn can be streaming: a row left live by an earlier turn is a
  // missed turn_complete, not something still growing.
  const lastTurnKey = turns[turns.length - 1]?.key ?? null;
  const isLiveTurn = useCallback(
    (turn) => turnRunning && turn.key === lastTurnKey && turn.messages.some((m) => m.isLive),
    [turnRunning, lastTurnKey]
  );

  return (
    <div className="flex-1 min-h-0 relative flex flex-col overflow-hidden @container">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`ai-conversation flex-1 min-h-0 overflow-y-auto px-3 @2xl:px-6 py-4 space-y-4 custom-scrollbar relative `}
      >
        {(filling || hiddenCount > 0 || hasOlder) && <div ref={sentinelRef} aria-hidden="true" className="h-px" />}
        {messages.length === 0 ? (
          // Show loading until host answers hydrate, avoiding false empty state.
          synced ? (
            <AiEmptyState
              engine={engine}
              engineMeta={engineMeta}
              workspacePath={workspacePath}
              bus={bus}
              fileBus={fileBus}
              onSendPrompt={onSendPrompt}
              onOpenResume={onOpenResume}
            />
          ) : (
            <AiLoadingState engine={engine} failed={hydrateFailed} onRetry={onReload} />
          )
        ) : (
          <>
            {(filling || hiddenCount > 0 || hasOlder) && (
              <button
                type="button"
                onClick={() => { vibrate(); handleLoadMore(); }}
                className="w-full py-1.5 text-[11px] font-mono text-text-muted hover:text-text bg-surface-2/50 hover:bg-surface-2 border border-border-subtle/60 rounded-brand transition-colors"
              >
                {hiddenCount > 0 ? `Load older · ${hiddenCount} more` : "Load older turns"}
              </button>
            )}
            {turns.map((turn, turnIdx) => {
              const [first, ...rest] = turn.messages;
              // A window can open mid-turn, with no prompt bubble yet; same shape, so the turn stays mounted when it arrives.
              const prompt = first.role === "user" ? first : null;
              return (
                <div key={turn.key} data-turn-key={turn.key} data-prompt-id={prompt?.id}>
                  {prompt && (
                    <MessageBubble
                      message={prompt}
                      engine={engine}
                      workspacePath={workspacePath}
                      onResolvePermission={onResolvePermission}
                      onRewind={onRewind}
                      onPreviewRewind={onPreviewRewind}
                      onCutLocal={onCutLocal}
                      rewindIndex={rewindIndex.get(prompt.id)}
                      canRewind={canRewind}
                      onFork={onFork}
                      fileBus={fileBus}
                    />
                  )}
                  <AiTurn
                    messages={prompt ? rest : turn.messages}
                    engine={engine}
                    workspacePath={workspacePath}
                    onResolvePermission={onResolvePermission}
                    isLive={isLiveTurn(turn)}
                    fileBus={fileBus}
                    showImages={turnIdx >= imagesFromTurn}
                  />
                  {prompt && !isLiveTurn(turn) && <PromptUsageLine usage={promptUsageFromEnd(usage, rewindIndex.get(prompt.id))} />}
                </div>
              );
            })}
            <AiTurnStatus sessionId={sessionId} engine={engine} hydrating={hydrating} />
          </>
        )}
      </div>

      {outlineOpen && (
        <PromptOutlineModal
          entries={prompts}
          activeId={activePromptId}
          onJump={jumpToPrompt}
          onFork={onFork}
          onPromptText={onPromptText}
          usage={usage}
          onOpenUsage={onOpenUsage}
          onClose={onCloseOutline}
        />
      )}

      {showScrollBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 right-6 p-2 rounded-full bg-surface-2 border border-border-subtle shadow-lg hover:bg-surface-3 text-text transition-all duration-150 z-30"
          title="Scroll to bottom"
        >
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  );
});