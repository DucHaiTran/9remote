"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { copyText } from "@/shared/utils/clipboard";
import { copySessionId } from "@/features/terminal/lib/copySessionId";
import { useTreeCollapse, TREE_ROOT } from "@/features/hosts/lib/treeCollapse";
import {
  Check, Download, EyeOff, GripVertical, Image, Loader2, MoreHorizontal, Pencil, Plus, RotateCw, Sparkles, X, Copy
} from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useFleetStore, emitWhenReady } from "@/shared/stores/fleetStore";
import { useNotificationStore } from "@/shared/stores/notificationStore";
import { connOf } from "@/shared/transport/hostConn";
import { statusVisual } from "@/shared/utils/statusVisual";
import { useDragReorder } from "@/features/terminal/hooks/useDragReorder";
import { DRAG_HOLD_MS, DRAG_MOVE_TOLERANCE_PX, SESSION_SWIPE, CLICK_SWALLOW_MS } from "@/features/terminal/constants/terminalConfig";
import { workspaceGitPath } from "@/features/terminal/lib/workspaceGrouping";
import { ProfileAvatar } from "@/features/browser/lib/profileAvatar";
import { useBrowserStore } from "@/shared/stores/browserStore";

const NO_TABS = [];
import { useTerminalStore } from "@/shared/stores/terminalStore";
import WorkspaceHeader from "@/features/terminal/components/WorkspaceHeader";
import { openGitGraph } from "@/features/fileExplorer/lib/openGitGraph";
import { openWorkspaceFiles } from "@/features/fileExplorer/lib/openWorkspaceFiles";
import SessionAgentIcon from "@/features/terminal/components/SessionAgentIcon";
import { isChatEngine, SWITCHABLE_STATES, switchSessionMode } from "@/features/terminal/lib/modeSwitch";
import ConversationInfoLine from "@/features/terminal/components/ConversationInfoLine";
import SessionMeta from "@/features/terminal/components/SessionMeta";
import PromptDialog from "@/shared/components/ui/PromptDialog";
import ConfirmDialog from "@/shared/components/ui/ConfirmDialog";
import IconMenu from "@/shared/components/ui/IconMenu";
import NewTerminalModal from "@/shared/components/ui/NewTerminalModal";
import { workspaceFolderName } from "@/features/terminal/lib/workspaceGrouping";
import FolderPickerModal from "@/features/terminal/components/FolderPickerModal";
import { addRecentWorkspace } from "@/features/fileExplorer/components/WorkspaceList";
import HostTreeRow from "./HostTreeRow";
import SessionTaskRows from "@/features/ai/components/SessionTaskRows";
import HostUpdateProgress from "./HostUpdateProgress";
import HostApprovalNotice from "./HostApprovalNotice";
import { hostTree, scopedWsId } from "../lib/fleetTree";

/**
 * ONE tree per host — the main host's and every other host's render through this.
 * The tree is host-agnostic: it draws `host` (label/status/workspaces/sessions/
 * statusMap, RAW ids) and acts through `actions` (the seam where main-host nav
 * and fleet-bus emits meet — see makeFleetActions). Whatever an action set leaves
 * null, its affordance simply does not render.
 */
export default function HostTree({
  host,
  actions = {},
  busRef = null,               // modal shells/agent-clis source (main or fleet)
  activeSessionId = null,
  activeWorkspaceId = null,    // RAW workspace id (null = ungrouped), if active
  connected = true,
  fileBus = null,              // git branch badges; another host's tree reads its own (hostConn)
  homeDir = null,
  hiddenPaneSessionIds = [],
  onUnhidePane = null,
  onAddWorkspace = null,       // custom flow (main host's folder picker); null = name prompt
  menuAddWorkspace = null,     // root menu's "New workspace" entry (main host)
  // Per-host feature doors: open remote desktop / the Android mirror ON THIS
  // host's conn. Callers gate by the capability flags; a null prop hides it.
  onOpenRemoteHost = null,
  onOpenMobileHost = null,
  // Main-host extras. When present they take over: the rich context menu replaces
  // the built-in ⋯, per-session agent map outranks the session's own field, and
  // live cwd map feeds SessionMeta.
  onRowContextMenu = null,     // (e, sessionId, name)
  onRowMenu = null,            // (sessionId, name, rect) — rich ⋯ menu
  agentBySession = null,
  cwdBySession = null,
  treeCls = "pl-3.5",
  mobile = false,             // bigger fonts + touch-sized buttons (mobile session list)
  onResumeAgentSession = null, // wired through to the new-terminal modal's history tab
  rowCls = "hover:bg-text/5 hover:text-text"
}) {
  const { t } = useI18n();
  const { isCollapsed, toggle: toggleNode } = useTreeCollapse(host.key);
  const open = !isCollapsed(TREE_ROOT);
  const [termModalWs, setTermModalWs] = useState(null);   // workspace id the modal creates in
  const [termModalTab, setTermModalTab] = useState("new"); // "history" when opened from the history button
  const [wsRename, setWsRename] = useState(null);         // {id, value}
  const [wsDelete, setWsDelete] = useState(null);         // {id, name}
  const [sessRename, setSessRename] = useState(null);     // {id, value}
  const [sessDelete, setSessDelete] = useState(null);     // {id, name}
  const [wsPicker, setWsPicker] = useState(false);        // fleet add-workspace folder picker
  const [shells, setShells] = useState([]);
  const [updateConfirm, setUpdateConfirm] = useState(false);

  const status = host.status || "full";
  const connecting = status === "connecting";
  // Honest readiness: "connecting" is NOT online — affordances stay disabled until
  // the bus actually answers, and queued commands cover the transition.
  const online = status === "full" || status === "online";
  // Each host answers for itself: the main host's bus state must never gate a
  // fleet host's actions (and vice versa).
  const actionable = status === "full" ? connected : online;
  // Only a host with a live signal expands: a dead host's cached sessions render
  // as if usable while every tap just blinks. "online" from the batched liveness
  // read still opens the bus lazily on expand; a bus that then fails flips the
  // host offline and the tree collapses on its own.
  const expandable = online;
  // Fleet hosts resolve their own bus/file API through hostConn (stable identity,
  // always-fresh current); the main host passes its own ref.
  const fleetConn = status !== "full" ? connOf(host.key) : null;
  const busTag = busRef || fleetConn?.busRef || null;
  // Every host gets the same tree: git badges, session meta and browser rows read the
  // host's own file API and bus — the main host's are handed in, another's come from hostConn.
  const treeFileBus = fileBus || fleetConn?.fileBus || null;
  // Another host's home folder, so its session paths shorten to "~" like the main host's.
  const [fleetHome, setFleetHome] = useState(null);
  useEffect(() => {
    if (homeDir || !fleetConn || !online) return;
    let live = true;
    emitWhenReady(host.key, () => {
      fleetConn.fileBus.getSystemInfo().then((info) => { if (live && info?.success) setFleetHome(info.homedir || null); });
    });
    return () => { live = false; };
  }, [homeDir, fleetConn, online, host.key]);
  const treeHomeDir = homeDir || fleetHome;

  // Shells for the new-terminal modal, fetched from THIS host's bus on demand.
  // Another host's bus may still be opening (they connect lazily): queue the ask until it is.
  useEffect(() => {
    if (termModalWs === null) return;
    const ask = (b) => b.emit("getShells", (res) => setShells(res?.shells || []));
    if (fleetConn) {
      useFleetStore.getState().ensureHost(host.key);
      emitWhenReady(host.key, ask);
      return;
    }
    if (busTag?.current?.emit) ask(busTag.current);
  }, [termModalWs, busTag, fleetConn, host.key]);

  const selectRow = (sessionId) => { vibrate(); actions.selectSession?.(sessionId); };
  const { dragId, registerEl, startDrag, consumeClick, peekMoved } = useDragReorder({
    axis: "y",
    onTap: selectRow,
    onCommit: (orderedIds) => actions.reorderSession?.(orderedIds),
    autoScroll: true
  });
  const wsDrag = useDragReorder({
    axis: "y",
    onCommit: (orderedIds) => actions.reorderWorkspaces?.(orderedIds),
    autoScroll: true
  });
  // Rows open their menu from the row itself, the same way for workspaces and sessions on
  // every host: right-click, or a touch hold released without moving (a hold that moves is
  // the reorder drag). With nothing to reorder there is no hold, and the browser's own
  // long-press arrives as a contextmenu instead.
  const [wsMenu, setWsMenu] = useState(null);     // {id, left, top}
  const [sessMenu, setSessMenu] = useState(null); // {id, left, top}
  const heldRef = useRef(false);                  // this touch press became a hold
  const clickSwallowRef = useRef(false);          // the click after a hold-menu is not a tap on the row
  const openWsMenu = (id, left, top) => { vibrate(); setWsMenu({ id, left, top }); };
  // The main desktop sidebar has its own richer session menu (onRowContextMenu).
  const openSessMenu = (id, title, left, top) => {
    if (onRowContextMenu) return onRowContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: left, clientY: top }, id, title);
    vibrate();
    setSessMenu({ id, left, top });
  };
  const holdThenMenu = (drag, openAt) => (down, id, ids) => {
    if (down.pointerType === "mouse") return drag.startDrag(down, id, ids);
    heldRef.current = true;
    drag.startDrag(down, id, ids);
    const onUp = (ev) => {
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      // Runs after the drag's own release handler, so its moved flag is still readable.
      if (ev.type === "pointerup" && !drag.peekMoved()) {
        clickSwallowRef.current = true;
        setTimeout(() => { clickSwallowRef.current = false; }, CLICK_SWALLOW_MS);
        openAt(id, ev.clientX, ev.clientY);
      }
      setTimeout(() => { heldRef.current = false; }, CLICK_SWALLOW_MS);
    };
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Touch long-press → drag, same gesture every host's rows share (no hover grip
  // on a phone). One ref serves every row: touch drives one press at a time, and
  // a swipe past the tolerance cancels the hold so scrolling stays untouched.
  const holdRef = useRef(null);
  // Until this touch ends the browser may not scroll: the first move after a hold otherwise
  // starts a page pan, which cancels the pointer and drops the drag (the "rung but nothing
  // moves" press). Lifted on the touch's own end.
  const lockTouchPan = () => {
    const stop = (e) => { if (e.cancelable) e.preventDefault(); };
    const release = () => {
      window.removeEventListener("touchmove", stop);
      window.removeEventListener("touchend", release);
      window.removeEventListener("touchcancel", release);
    };
    window.addEventListener("touchmove", stop, { passive: false });
    window.addEventListener("touchend", release);
    window.addEventListener("touchcancel", release);
  };
  const clearHold = () => {
    if (holdRef.current) { clearTimeout(holdRef.current.timer); holdRef.current = null; }
  };
  const armHold = (e, id, ids, begin = startDrag) => {
    if (ids.length < 2 || !actionable) return;
    if (e.pointerType === "mouse") { begin(e, id, ids); return; }
    const start = { x: e.clientX, y: e.clientY };
    // clientX/Y and pointerType outlive the dispatched event inside the timer
    const down = e;
    const timer = setTimeout(() => { clearHold(); vibrate(); lockTouchPan(); begin(down, id, ids); }, DRAG_HOLD_MS);
    holdRef.current = { timer, start };
  };
  const moveHold = (e) => {
    const h = holdRef.current;
    if (!h) return;
    if (Math.abs(e.clientX - h.start.x) > DRAG_MOVE_TOLERANCE_PX || Math.abs(e.clientY - h.start.y) > DRAG_MOVE_TOLERANCE_PX) clearHold();
  };
  // While a drag is live, touch scrolling must not fight the transform
  // Mobile row swipe: left asks to close the session, right marks a finished one as seen.
  // One touch at a time, so one ref and one offset serve every row.
  const swipeRef = useRef(null); // {id, x, y, active, canClose, canRead}
  const swipedRef = useRef(false); // the release that ended a swipe must not also select the row
  const [swipe, setSwipe] = useState(null); // {id, dx, settling} while a row follows the finger or glides back
  const swipeStart = (e, id, canRead) => {
    const canClose = !!actions.deleteSession;
    if (!mobile || e.pointerType === "mouse" || (!canClose && !canRead)) return;
    swipeRef.current = { id, x: e.clientX, y: e.clientY, active: false, canClose, canRead };
  };
  const swipeMove = (e) => {
    const s = swipeRef.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.active) {
      if (Math.abs(dy) > DRAG_MOVE_TOLERANCE_PX && Math.abs(dy) >= Math.abs(dx)) { swipeRef.current = null; return; }
      if (Math.abs(dx) < SESSION_SWIPE.startPx || Math.abs(dx) < Math.abs(dy) * SESSION_SWIPE.ratio) return;
      // A direction with nothing to do never starts: a running session does not slide right.
      if (dx < 0 ? !s.canClose : !s.canRead) { swipeRef.current = null; return; }
      s.active = true;
      clearHold();
    }
    const min = s.canClose ? -SESSION_SWIPE.maxPx : 0;
    const max = s.canRead ? SESSION_SWIPE.maxPx : 0;
    setSwipe({ id: s.id, dx: Math.max(min, Math.min(max, dx)) });
  };
  const swipeEnd = (e, name) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s?.active) return;
    swipedRef.current = true;
    // Glide home: the row keeps its offset for one frame with a transition on, then drops it.
    setSwipe((cur) => (cur?.id === s.id ? { id: s.id, dx: 0, settling: true } : cur));
    setTimeout(() => setSwipe((cur) => (cur?.id === s.id && cur.settling ? null : cur)), SESSION_SWIPE.settleMs);
    if (e.type !== "pointerup") return;
    const dx = e.clientX - s.x;
    if (s.canClose && dx <= -SESSION_SWIPE.closePx) {
      vibrate();
      setSessDelete({ id: s.id, name });
    } else if (s.canRead && dx >= SESSION_SWIPE.closePx) {
      vibrate();
      useNotificationStore.getState().clearNotification(s.id);
    }
  };
  const consumeSwipe = () => {
    const was = swipedRef.current;
    swipedRef.current = false;
    return was;
  };

  const anyDrag = dragId || wsDrag.dragId;
  useEffect(() => {
    if (!anyDrag) return;
    const stopScroll = (e) => e.preventDefault();
    window.addEventListener("touchmove", stopScroll, { passive: false });
    return () => window.removeEventListener("touchmove", stopScroll);
  }, [anyDrag]);


  const groups = hostTree(host.sessions, host.workspaces);
  // This host's live ids — the modal's history rows check the host's open tag against them.
  const liveIds = useMemo(() => new Set((host.sessions || []).map((s) => s.id)), [host.sessions]);

  const createIn = (name, shellId, agent, yolo, cwd, nameIsAuto) => {
    actions.createSession?.(name, termModalWs === "ungrouped" ? null : termModalWs, shellId, cwd, agent, yolo, nameIsAuto);
    setTermModalWs(null);
  };

  return (
    <div>
      <HostTreeRow
        mobile={mobile}
        hostKey={host.key}
        label={host.label}
        connected={online}
        connecting={connecting}
        mutedOffline={status !== "full"}
        collapsed={!open}
        meta={connecting ? <Loader2 size={12} className="animate-spin text-text-subtle" /> : null}
        hostUpdating={!!host.updating}
        version={host.version || null}
        onSyncNames={actionable && busTag?.current ? () => busTag.current?.emit("syncSessionNames", { all: true }, () => {}) : null}
        onOpenRemote={online && host.remoteAvailable && onOpenRemoteHost ? () => onOpenRemoteHost(host.key) : null}
        onOpenMobile={online && host.mobileAvailable && onOpenMobileHost && !host.updating ? () => onOpenMobileHost(host.key) : null}
        onToggleCollapse={expandable ? () => {
          vibrate();
          if (!open) useFleetStore.getState().ensureHost(host.key); // expanding opens the bus
          toggleNode(TREE_ROOT);
        } : null}
        // The viewed host reconnects through the workspace wire (useBus), every
        // other host through its registry bus — the row never learns which.
        onConnect={status === "offline" ? (host.onConnect || (() => useFleetStore.getState().connectHost(host.key))) : null}
        onDisconnect={host.onDisconnect}
        // The add-workspace door only exists on a host that can answer (its picker
        // browses that machine's disks); offline/connecting rows hide it.
        onAddWorkspace={actionable ? (menuAddWorkspace ?? (status !== "full" ? () => setWsPicker(true) : null)) : null}
        onRename={actions.renameHost}
        onDelete={actions.deleteHost}
        showAdd={false}
      />

      {/* Updating or awaiting admission: the leaves are not this host's truth
          right now — hide them and let the row answer for itself. */}
      {host.updating ? (
        <div className={`${treeCls} py-2`}>
          <HostUpdateProgress />
        </div>
      ) : host.approval ? (
        <div className={treeCls}>
          <HostApprovalNotice hostKey={host.key} approval={host.approval} onDeleteHost={actions.deleteHost} />
        </div>
      ) : open && expandable && (
        <div className={treeCls}>
          {/* Update-available — one compact pill, first item of the tree (the
              slot that turns into update progress / approval notice later).
              The tree stays usable; the row itself only carries the dot. */}
          {host.updateAvailable && host.canSelfUpdate && !host.approval && (
            <button
              type="button"
              onClick={() => { vibrate(); setUpdateConfirm(true); }}
              title={t("menu.updateAvailableTitle")}
              className="flex items-center gap-1.5 px-2 py-1 mb-1 max-w-full text-[11px] font-medium text-brand-400 hover:text-brand-300 bg-brand-500/10 hover:bg-brand-500/20 rounded-brand transition-colors"
            >
              <Download size={12} className="shrink-0" />
              <span className="truncate">
                {t("menu.updateNow")}{host.updateAvailable?.version ? ` · ${host.updateAvailable.version}` : ""}
              </span>
            </button>
          )}
          {groups.map(({ workspace, sessions }) => {
            const rawId = workspace?.id ?? null;
            const wsKey = rawId ?? "ungrouped";
            // Callers hand undefined when the active workspace belongs to another
            // host — null means THIS host's ungrouped is active.
            const isActiveWs = activeWorkspaceId === rawId;
            // Only real workspaces move; "ungrouped" always stays last.
            const wsIds = groups.map((g) => g.workspace?.id).filter((id) => id != null);
            const wsDragging = rawId != null && wsDrag.dragId === rawId;
            return (
              <div
                key={wsKey}
                ref={rawId != null ? wsDrag.registerEl(rawId) : undefined}
                className={`flex flex-col ${mobile ? "" : "mt-1 first:mt-0"} ${wsDragging ? "relative z-20 opacity-90 shadow-lg ring-1 ring-brand-500 rounded-[3px] bg-surface" : ""}`}
              >
                <WorkspaceHeader
                  mobile={mobile}
                  workspace={{ id: rawId, name: workspace?.name || t("workspaces.ungrouped"), path: workspace?.path || null, items: sessions }}
                  isActive={isActiveWs}
                  connected={actionable}
                  fileBus={treeFileBus}
                  statusMap={host.statusMap}
                  collapsed={isCollapsed(wsKey)}
                  onToggleCollapse={() => { if (wsDrag.consumeClick() || clickSwallowRef.current) return; toggleNode(wsKey); }}
                  menuAnchor={wsMenu?.id === wsKey ? wsMenu : null}
                  onMenuClose={() => setWsMenu(null)}
                  // A touch hold already owns this press (menu on release, drag on move);
                  // otherwise right-click / the browser's long-press opens the menu here.
                  onContextMenu={(e) => { e.preventDefault(); if (heldRef.current) return; openWsMenu(wsKey, e.clientX, e.clientY); }}
                  dragHandlers={rawId != null && actions.reorderWorkspaces ? {
                    onPointerDown: (e) => armHold(e, rawId, wsIds, holdThenMenu(wsDrag, (id, x, y) => setWsMenu({ id, left: x, top: y }))),
                    onPointerMove: moveHold,
                    onPointerUp: clearHold,
                    onPointerCancel: clearHold,
                    onPointerLeave: clearHold
                  } : null}
                  onSelect={actions.selectWorkspace ? () => { vibrate(); actions.selectWorkspace(rawId); } : null}
                  onNewTerminal={actions.createSession ? () => { setTermModalTab("new"); setTermModalWs(wsKey); } : null}
                  onOpenHistory={onResumeAgentSession && workspace?.path ? () => { setTermModalTab("history"); setTermModalWs(wsKey); } : null}
                  onOpenGraph={workspace?.path ? () => openGitGraph({
                    // Another host's workspace is listed under its scoped id, and its git
                    // calls must go to that machine.
                    workspaceId: fleetConn ? scopedWsId(host.key, rawId ?? "_") : rawId,
                    workspacePath: workspace.path,
                    hostKey: fleetConn ? host.key : null
                  }) : null}
                  onOpenFiles={workspace?.path && !fleetConn ? () => openWorkspaceFiles({ workspaceId: rawId, workspacePath: workspace.path }) : null}
                  onAddWorkspace={menuAddWorkspace}
                  hostCaption={host.version ? `Host ${host.label || "Local"}: ${host.version}` : null}
                  onRename={actions.renameWorkspace && rawId != null ? () => setWsRename({ id: rawId, value: workspace.name, folder: workspaceFolderName(workspace) }) : null}
                  onDelete={actions.deleteWorkspace && rawId != null ? () => setWsDelete({ id: rawId, name: workspace.name }) : null}
                />
                {!isCollapsed(wsKey) && sessions.map((s, i) => {
                  const st = host.statusMap?.[s.id]?.state || "idle";
                  const v = statusVisual(st);
                  const isActive = activeSessionId === s.id;
                  const isDragging = dragId === s.id;
                  const hidden = hiddenPaneSessionIds.includes(s.id);
                  const title = s.name || t("terminal.defaultName");
                  const swipeDx = swipe?.id === s.id ? swipe.dx : 0;
                  const sliding = swipe?.id === s.id;
                  const settling = sliding && !!swipe.settling;
                  // Same rule as the row menu: only a finished terminal has a badge to clear.
                  const canMarkRead = st === "done";
                  const swipeArmed = Math.abs(swipeDx) >= SESSION_SWIPE.closePx;
                  return (
                    <Fragment key={s.id}>
                    <div className={`relative ${sliding ? "overflow-hidden rounded-[3px]" : ""}`}>
                    {sliding && (
                      <div
                        aria-hidden="true"
                        className={`absolute inset-0 flex items-center px-5 text-white ${swipeDx > 0 ? "justify-start bg-green-600/85" : "justify-end bg-red-600/85"}`}
                      >
                        <span className={`flex items-center gap-1.5 text-[13px] font-medium transition-transform ${swipeArmed ? "scale-110" : "scale-90 opacity-80"}`}>
                          {swipeDx > 0 ? <Check size={16} /> : <X size={16} />}
                          {swipeDx > 0 ? t("sessions.markRead") : t("sessions.closeTitle")}
                        </span>
                      </div>
                    )}
                    <div
                      ref={registerEl(s.id)}
                      data-sid={s.id}
                      style={mobile ? {
                        "--i": String(Math.min(i, 6)),
                        ...(sliding ? {
                          animation: "none",
                          transform: `translateX(${swipeDx}px)`,
                          transition: settling ? `transform ${SESSION_SWIPE.settleMs}ms ease-out` : "none"
                        } : {})
                      } : undefined}
                      className={`group flex items-center gap-1.5 ${mobile ? "pl-6 pr-9 list-rise" : "pl-3.5 pr-2"} py-1.5 ml-0.5 rounded-[3px] text-left relative cursor-pointer select-none touch-pan-y ${
                        // Sliding: an opaque face, so the action layer shows only where the row has moved off.
                        sliding ? "text-text" : isActive ? "bg-brand-500/15 text-text" : `text-text/85 active:bg-text/[0.06] ${rowCls}`
                      } ${isDragging ? "z-20 opacity-90 shadow-lg ring-1 ring-brand-500" : "transition-colors"} ${sliding ? (isActive ? "bg-[color-mix(in_srgb,var(--color-brand-500)_15%,var(--surface))]" : "bg-surface") : ""}`}
                      onClick={() => { if (consumeClick() || consumeSwipe() || clickSwallowRef.current) return; selectRow(s.id); }}
                      onPointerDown={(e) => { armHold(e, s.id, sessions.map((i) => i.id), holdThenMenu({ startDrag, peekMoved }, (id, x, y) => openSessMenu(id, title, x, y))); swipeStart(e, s.id, canMarkRead); }}
                      onPointerMove={(e) => { moveHold(e); swipeMove(e); }}
                      onPointerUp={(e) => { clearHold(); swipeEnd(e, title); }}
                      onPointerCancel={(e) => { clearHold(); swipeEnd(e, title); }}
                      onPointerLeave={(e) => { clearHold(); swipeEnd(e, title); }}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (heldRef.current) return; openSessMenu(s.id, title, e.clientX, e.clientY); }}
                    >
                      {actionable && (
                        <button
                          data-gid={wsKey === "ungrouped" ? "" : rawId}
                          data-sid={s.id}
                          onPointerDown={(e) => { e.stopPropagation(); startDrag(e, s.id, sessions.map((i) => i.id)); }}
                          disabled={sessions.length < 2}
                          className="absolute left-0 top-1/2 -translate-y-1/2 z-10 p-0.5 text-text-subtle opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing touch-none disabled:opacity-0 disabled:cursor-default"
                          tabIndex={-1}
                        >
                          <GripVertical size={12} />
                        </button>
                      )}
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 term-dot ${v.cls}${v.pulse ? ` pulse-${v.pulse}` : ""}`} style={{ background: v.dot }} />
                      <span className="flex-1 min-w-0 flex flex-col">
                        <span className={`flex items-center gap-1.5 min-w-0 ${isActive ? "font-medium" : ""}`}>
                          <SessionAgentIcon sessionId={s.id} agent={agentBySession?.[s.id] ?? s.agent} tool={host.statusMap?.[s.id]?.tool} fg={host.statusMap?.[s.id]?.fg} />
                          <span className={`${mobile ? "text-[17px]" : "text-[11px]"} truncate`} data-tip={title}>{title}</span>
                          {hidden && onUnhidePane && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onPointerDown={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => { e.stopPropagation(); vibrate(); onUnhidePane(s.id); }}
                              className="p-0.5 rounded text-amber-400 hover:text-amber-300 hover:bg-amber-400/20 transition-colors flex items-center justify-center shrink-0 ml-1"
                              title={t("sessions.showPanel") || "Show panel"}
                            >
                              <EyeOff size={12} />
                            </button>
                          )}
                        </span>
                        <SessionMeta
                          mobile={mobile}
                          fileBus={treeFileBus}
                          cwd={cwdBySession?.[s.id] ?? s.cwd ?? s.workspacePath}
                          basePath={workspaceGitPath({ path: workspace?.path || null, items: sessions })}
                          homeDir={treeHomeDir}
                          sessionId={s.id}
                          hostKey={host.key}
                          refreshKey={host.statusMap?.[s.id]?.state}
                        />
                      </span>
                      {/* Row actions — the ExplorerRow door: text runs full width,
                          hover floats the cluster over its end with a backdrop. */}
                      <div className={`absolute right-1 top-1/2 -translate-y-1/2 flex items-center ${mobile ? "opacity-100" : "px-1 rounded-[3px] bg-surface-2 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-60"} transition-opacity`}>
                        {onRowMenu ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              vibrate();
                              const r = e.currentTarget.getBoundingClientRect();
                              onRowMenu(s.id, title, r);
                            }}
                            className="p-0.5 text-text-subtle hover:text-text rounded-[2px] transition-colors"
                            title={t("sessions.sessionActions")}
                          >
                            <MoreHorizontal size={mobile ? 18 : 13.5} />
                          </button>
                        ) : (
                          <IconMenu
                            size={mobile ? 18 : 13.5}
                            label={t("sessions.sessionActions")}
                            revealCls=""
                            anchor={sessMenu?.id === s.id ? sessMenu : null}
                            onClose={() => setSessMenu(null)}
                            items={[
                              host.version && { info: true, label: `Host ${host.label || "Local"}: ${host.version}` },
                              { label: "conversationInfo", node: <ConversationInfoLine bus={busTag?.current} sessionId={s.id} /> },
                              // Same rule as the sidebar's context menu: only a finished terminal has a badge to clear.
                              st === "done" && {
                                icon: Check,
                                label: t("sessions.markRead"),
                                amber: true,
                                onClick: () => useNotificationStore.getState().clearNotification(s.id)
                              },
                              actions.renameSession && {
                                icon: Pencil,
                                label: t("sessions.editName"),
                                onClick: () => setSessRename({ id: s.id, value: s.name || "" })
                              },
                              (cwdBySession?.[s.id] || s.cwd || s.workspacePath) && {
                                icon: Copy,
                                label: t("files.copyPath"),
                                onClick: () => copyText(cwdBySession?.[s.id] || s.cwd || s.workspacePath).catch(() => {})
                              },
                              {
                                icon: Copy,
                                label: t("sessions.copySessionId"),
                                onClick: () => copySessionId(busTag?.current, s.id, host.statusMap?.[s.id]?.conversationId)
                              },
                              // Same conversation, other surface: the CLI in a terminal ⇄ the chat UI.
                              isChatEngine(agentBySession?.[s.id] ?? s.agent) && busTag?.current && SWITCHABLE_STATES.has(st) && {
                                icon: Sparkles,
                                label: (agentBySession?.[s.id] ?? s.agent)?.endsWith("-ui") ? t("sessions.openAsTerminal") : t("sessions.openAsUi"),
                                onClick: () => switchSessionMode(busTag.current, s.id, agentBySession?.[s.id] ?? s.agent, (err) => alert(err || t("sessions.modeSwitchFailed")))
                              },
                              // The tab takes its conversation's name again and follows it from here.
                              (agentBySession?.[s.id] ?? s.agent ?? host.statusMap?.[s.id]?.tool) && busTag?.current && {
                                icon: RotateCw,
                                label: t("sessions.syncNameFromChat"),
                                onClick: () => busTag.current?.emit("syncSessionNames", { sessionId: s.id }, () => {})
                              },
                              actions.backgroundSession && {
                                icon: Image,
                                label: t("menu.terminalBackground"),
                                onClick: () => actions.backgroundSession(s)
                              },
                              actions.deleteSession && {
                                icon: X,
                                label: t("sessions.closeTitle"), danger: true,
                                onClick: () => setSessDelete({ id: s.id, name: s.name || "" })
                              }
                            ]}
                          />
                        )}
                      </div>
                    </div>
                    </div>
                    {/* Running sub-agents/background shells of this session — temporarily hidden */}
                    {/* <SessionTaskRows
                      sessionId={s.id}
                      records={host.tasksBySession?.[s.id]}
                      engine={host.statusMap?.[s.id]?.tool || "claude"}
                      mobile={mobile}
                      hostKey={host.key}
                      busRef={busTag}
                    /> */}
                    </Fragment>
                  );
                })}
                {!isCollapsed(wsKey) && busTag && (
                  <BrowserTreeRow
                    busRef={busTag}
                    storeKey={rawId ?? "default"}
                    workspaceId={rawId}
                    mobile={mobile}
                    rowCls={rowCls}
                    onSelectWorkspace={actions.selectWorkspace ? () => actions.selectWorkspace(rawId) : null}
                  />
                )}
                {!isCollapsed(wsKey) && (
                  mobile ? (
                    <button
                      onClick={() => { vibrate(); setTermModalWs(wsKey); }}
                      disabled={!actionable}
                      className="w-full flex items-center gap-1.5 pl-[38px] py-1.5 text-left text-[15px] text-text-muted hover:text-brand-500 transition-colors disabled:opacity-40"
                      title={t("workspaces.addTerminal")}
                    >
                      <Plus size={15} className="flex-shrink-0" />
                      <span>{t("terminal.newTerminal")}</span>
                    </button>
                  ) : sessions.length === 0 ? (
                    <button
                      onClick={() => { vibrate(); setTermModalWs(wsKey); }}
                      disabled={!actionable}
                      className="w-full flex items-center gap-1.5 pl-3.5 pr-2 py-1.5 text-left text-[12px] text-text-subtle hover:text-brand-500 transition-colors disabled:opacity-40"
                      title={t("workspaces.addTerminal")}
                    >
                      <Plus size={12} className="flex-shrink-0" />
                      <span>{t("terminal.newTerminal")}</span>
                    </button>
                  ) : null
                )}
              </div>
            );
          })}

          <button
            onClick={() => { vibrate(); if (onAddWorkspace) onAddWorkspace(); else setWsPicker(true); }}
            disabled={!actionable}
            className={`w-full flex items-center gap-1.5 ${mobile ? "text-[15px] text-text-muted" : "text-[12px] mt-1 text-text-subtle"} py-1.5 text-left hover:text-brand-500 transition-colors disabled:opacity-40`}
            title={t("workspaces.newWorkspace")}
          >
            <Plus size={mobile ? 18 : 12} className="flex-shrink-0" />
            <span>{t("workspaces.newWorkspace")}</span>
          </button>
        </div>
      )}

      {termModalWs !== null && (
        <NewTerminalModal
          onClose={() => setTermModalWs(null)}
          onCreate={createIn}
          initialTab={termModalTab}
          shells={shells}
          busRef={busTag}
          hostKey={host.key}
          onResumeAgentSession={onResumeAgentSession}
          onSelectSession={actions.selectSession}
          liveSessionIds={liveIds}
          connected={actionable}
          workspaceId={termModalWs === "ungrouped" ? null : termModalWs}
          workspacePath={host.workspaces?.find((w) => w.id === (termModalWs === "ungrouped" ? null : termModalWs))?.path || null}
          workspaceName={termModalWs === "ungrouped" ? t("workspaces.ungrouped") : host.workspaces?.find((w) => w.id === termModalWs)?.name || ""}
          suggestName={`${t("terminal.defaultName")} ${(host.sessions?.length || 0) + 1}`}
        />
      )}

      {wsPicker && fleetConn && (
        <FolderPickerModal
          fileBus={fleetConn.fileBus}
          scope={fleetConn.scope}
          onSelect={(folderPath) => {
            setWsPicker(false);
            if (!folderPath) return;
            // Main-flow parity (layout.js createWorkspaceAt): name from the folder,
            // recents on this host's scope; no terminal is opened for it.
            const name = folderPath.split("/").filter(Boolean).pop() || folderPath;
            addRecentWorkspace(folderPath, fleetConn.scope);
            actions.createWorkspace?.(name, folderPath);
          }}
          onClose={() => setWsPicker(false)}
        />
      )}

      {wsRename !== null && (
        <PromptDialog
          title={t("workspaces.rename")}
          value={wsRename.value}
          placeholder={wsRename.folder || ""}
          onChange={(value) => setWsRename({ ...wsRename, value })}
          onSubmit={() => {
            // Clearing the alias falls back to the folder's own name.
            const name = wsRename.value.trim() || wsRename.folder || "";
            if (name) actions.renameWorkspace?.(wsRename.id, name);
            setWsRename(null);
          }}
          onClose={() => setWsRename(null)}
        />
      )}

      {wsDelete !== null && (
        <ConfirmDialog
          isOpen
          onClose={() => setWsDelete(null)}
          onConfirm={() => { actions.deleteWorkspace?.(wsDelete.id); setWsDelete(null); }}
          title={t("workspaces.deleteTitle")}
          message={t("workspaces.deleteMessage", { name: wsDelete.name })}
          confirmText={t("common.delete")}
        />
      )}

      <ConfirmDialog
        isOpen={updateConfirm}
        onClose={() => setUpdateConfirm(false)}
        onConfirm={() => { setUpdateConfirm(false); useFleetStore.getState().requestHostUpdate(host.key, "update"); }}
        title={t("menu.updateConfirmTitle")}
        message={t("menu.updateConfirmMessage")}
      />

      {sessRename !== null && (
        <PromptDialog
          title={t("sessions.editName")}
          value={sessRename.value}
          onChange={(value) => setSessRename({ ...sessRename, value })}
          onSubmit={() => {
            const name = sessRename.value.trim();
            if (name) actions.renameSession?.(sessRename.id, name);
            setSessRename(null);
          }}
          onClose={() => setSessRename(null)}
        />
      )}

      {sessDelete !== null && (
        <ConfirmDialog
          isOpen
          onClose={() => setSessDelete(null)}
          onConfirm={() => { actions.deleteSession?.(sessDelete.id); setSessDelete(null); }}
          title={t("sessions.closeTitle")}
          message={t("sessions.closeMessage", { name: sessDelete.name || "" })}
          confirmText={t("common.close")}
        />
      )}
    </div>
  );
}


// The workspace's browser TABS as pseudo-session rows: same row shape as a
// terminal session — profile-colored dot, profile avatar, session-font title.
function BrowserTreeRow({ busRef, storeKey, workspaceId, mobile, rowCls, onSelectWorkspace }) {
  const profile = useBrowserStore((s) => s.workspaceProfiles[storeKey] || "default");
  const tabs = useBrowserStore((s) => s.tabsByWorkspace[storeKey] ?? NO_TABS);
  const activeTabId = useBrowserStore((s) => s.activeByWorkspace[storeKey] || null);
  const isBrowserView = useTerminalStore((s) => {
    const stack = s.viewStack;
    return Boolean(stack && stack[stack.length - 1]?.type === "browser");
  });
  const pushView = useTerminalStore((s) => s.pushView);
  // Judge "active" from the live pick: the mobile list passes HostTree no active id.
  const activeWs = useTerminalStore((s) => (s.activeWorkspaceId ?? null) === workspaceId);
  const setActiveWorkspaceId = useTerminalStore((s) => s.setActiveWorkspaceId);
  if (!tabs.length) return null;
  const open = (targetId) => {
    vibrate();
    if (!activeWs) {
      // No selection door (mobile list): aim the pane at this workspace directly.
      if (onSelectWorkspace) onSelectWorkspace();
      else setActiveWorkspaceId(workspaceId);
    }
    useBrowserStore.getState().setActive(storeKey, targetId);
    pushView({ type: "browser" });
  };
  return tabs.map((tab) => {
    const isActive = isBrowserView && activeWs && tab.id === activeTabId;
    const title = tab.title || "Browser";
    return (
      <div
        key={tab.id}
        className={`group flex items-center gap-1.5 ${mobile ? "pl-6" : "pl-3.5"} pr-2 py-1.5 ml-0.5 rounded-[3px] text-left relative cursor-pointer select-none touch-pan-y transition-colors ${
          isActive ? "bg-brand-500/15 text-text" : `text-text-muted ${rowCls}`
        }`}
        onClick={() => open(tab.id)}
        title={tab.url}
      >
        <span className="w-2 h-2 rounded-full flex-shrink-0 bg-white shadow-[0_0_4px_rgba(255,255,255,0.8)]" />
        <ProfileAvatar name={profile} size={14} />
        <span className={`flex-1 min-w-0 truncate ${mobile ? "text-base" : "text-[11px]"} ${isActive ? "font-medium" : ""}`} data-tip={title}>{title}</span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            vibrate();
            busRef?.current?.emit?.("browser:invoke", {
              action: "close",
              payload: { targetId: tab.id, profile: useBrowserStore.getState().workspaceProfiles[storeKey] || "default" }
            }, () => {});
            const st = useBrowserStore.getState();
            const next = (st.tabsByWorkspace[storeKey] || []).filter((t2) => t2.id !== tab.id);
            st.setTabs(storeKey, next);
            if (st.activeByWorkspace[storeKey] === tab.id) st.setActive(storeKey, next[0]?.id || null);
          }}
          className={`p-0.5 rounded text-text-muted hover:text-text hover:bg-surface-3 shrink-0 ${mobile ? "flex" : "opacity-0 group-hover:opacity-100"} transition-opacity`}
          title="Close tab"
        >
          <X size={12} />
        </button>
      </div>
    );
  });
}
