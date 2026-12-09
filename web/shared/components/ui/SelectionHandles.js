"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/shared/i18n";
import {
  SELECTION_HANDLES_UA, SELECTION_HANDLE_SIZE, SELECTION_TOOLBAR_GAP,
  SELECTION_TOOLBAR_HEIGHT, SELECTION_COPIED_MS, SELECTION_SKIP_SELECTOR
} from "./selectionHandlesConfig";

const isEnabled = () =>
  window.matchMedia("(display-mode: standalone)").matches && SELECTION_HANDLES_UA.test(navigator.userAgent);

const elementOf = (node) => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement);

// Range edges in document order, whatever direction the selection was made in.
function orderedEdges(sel) {
  const range = sel.getRangeAt(0);
  return { start: [range.startContainer, range.startOffset], end: [range.endContainer, range.endOffset], range };
}

function readSelection() {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  if (elementOf(sel.anchorNode)?.closest(SELECTION_SKIP_SELECTOR)) return null;
  const { range } = orderedEdges(sel);
  const rects = [...range.getClientRects()].filter((r) => r.width || r.height);
  if (!rects.length) return null;
  const first = rects[0];
  const last = rects[rects.length - 1];
  const top = Math.min(...rects.map((r) => r.top));
  return {
    start: { x: first.left, y: first.bottom, mid: first.top + first.height / 2 },
    end: { x: last.right, y: last.bottom, mid: last.top + last.height / 2 },
    top,
    centerX: (first.left + last.right) / 2
  };
}

// Draws drag handles + a Copy button for a text selection where the browser draws none.
export default function SelectionHandles() {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const [geo, setGeo] = useState(null);
  const [copied, setCopied] = useState(false);
  const startRef = useRef(null);
  const endRef = useRef(null);
  const copyRef = useRef(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR-safe read after mount
  useEffect(() => setEnabled(isEnabled()), []);

  useEffect(() => {
    if (!enabled) return;
    const update = () => setGeo(readSelection());
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [enabled]);

  const visible = enabled && !!geo;

  useEffect(() => {
    if (!visible) return;
    const cleanups = [];
    const dragHandle = (el, which) => {
      let grabDy = 0;
      let fixed = null;
      const onStart = (e) => {
        e.preventDefault();
        const sel = document.getSelection();
        if (!sel?.rangeCount) return;
        const edges = orderedEdges(sel);
        fixed = which === "start" ? edges.end : edges.start;
        const g = readSelection();
        if (!g) return;
        grabDy = e.touches[0].clientY - g[which].mid;
      };
      const onMove = (e) => {
        e.preventDefault();
        if (!fixed) return;
        const touch = e.touches[0];
        const caret = document.caretRangeFromPoint?.(touch.clientX, touch.clientY - grabDy);
        if (!caret || elementOf(caret.startContainer)?.closest(SELECTION_SKIP_SELECTOR)) return;
        document.getSelection().setBaseAndExtent(fixed[0], fixed[1], caret.startContainer, caret.startOffset);
      };
      const onEnd = () => { fixed = null; };
      el.addEventListener("touchstart", onStart, { passive: false });
      el.addEventListener("touchmove", onMove, { passive: false });
      el.addEventListener("touchend", onEnd);
      el.addEventListener("touchcancel", onEnd);
      cleanups.push(() => {
        el.removeEventListener("touchstart", onStart);
        el.removeEventListener("touchmove", onMove);
        el.removeEventListener("touchend", onEnd);
        el.removeEventListener("touchcancel", onEnd);
      });
    };
    if (startRef.current) dragHandle(startRef.current, "start");
    if (endRef.current) dragHandle(endRef.current, "end");

    const copyEl = copyRef.current;
    if (copyEl) {
      // Touch on the button must not clear the selection it copies.
      const keep = (e) => e.preventDefault();
      const onCopy = async (e) => {
        e.preventDefault();
        const sel = document.getSelection();
        const text = sel?.toString() || "";
        if (!text) return;
        await navigator.clipboard.writeText(text).catch(() => document.execCommand("copy"));
        setCopied(true);
        setTimeout(() => { setCopied(false); sel.removeAllRanges(); }, SELECTION_COPIED_MS);
      };
      copyEl.addEventListener("touchstart", keep, { passive: false });
      copyEl.addEventListener("touchend", onCopy);
      copyEl.addEventListener("mousedown", keep);
      copyEl.addEventListener("click", onCopy);
      cleanups.push(() => {
        copyEl.removeEventListener("touchstart", keep);
        copyEl.removeEventListener("touchend", onCopy);
        copyEl.removeEventListener("mousedown", keep);
        copyEl.removeEventListener("click", onCopy);
      });
    }
    return () => cleanups.forEach((fn) => fn());
  }, [visible]);

  if (!visible) return null;

  const half = SELECTION_HANDLE_SIZE / 2;
  const handleStyle = (pt, side) => ({
    position: "fixed",
    left: side === "start" ? pt.x - SELECTION_HANDLE_SIZE : pt.x,
    top: pt.y,
    width: SELECTION_HANDLE_SIZE,
    height: SELECTION_HANDLE_SIZE,
    borderRadius: side === "start" ? `${half}px 0 ${half}px ${half}px` : `0 ${half}px ${half}px ${half}px`,
    touchAction: "none"
  });
  const toolbarTop = Math.max(SELECTION_TOOLBAR_GAP, geo.top - SELECTION_TOOLBAR_HEIGHT - SELECTION_TOOLBAR_GAP);

  return (
    <>
      <div ref={startRef} className="z-[9999] bg-amber-400 border-2 border-white shadow-lg" style={handleStyle(geo.start, "start")} />
      <div ref={endRef} className="z-[9999] bg-amber-400 border-2 border-white shadow-lg" style={handleStyle(geo.end, "end")} />
      <button
        ref={copyRef}
        type="button"
        className="fixed z-[9999] -translate-x-1/2 rounded-lg bg-amber-400 border border-white/60 px-3 text-sm font-medium text-black shadow-lg"
        style={{ left: Math.min(Math.max(geo.centerX, 50), window.innerWidth - 50), top: toolbarTop, height: SELECTION_TOOLBAR_HEIGHT, touchAction: "none" }}
      >
        {copied ? t("common.copied") : t("common.copy")}
      </button>
    </>
  );
}
