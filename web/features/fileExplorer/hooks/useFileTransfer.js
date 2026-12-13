"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { dataTransferToItems } from "@/features/fileExplorer/lib/dataTransfer";
import { vibrate } from "@/shared/utils/vibration";
import { startDownload } from "@/features/fileExplorer/lib/downloads";

// Upload (drop / paste) and download plumbing for the mobile explorer: progress
// state, the overwrite prompt, and drag-over highlighting.
// Extracted verbatim from FileExplorer.
export function useFileTransfer({ fileBus, currentPath, isBrowsing, onDone }) {
  const [transfer, setTransfer] = useState(null);      // { total, done, current, ratio }
  const [dragOver, setDragOver] = useState(false);
  const [conflict, setConflict] = useState(null);      // { name, resolve }

  // Kick off an upload batch into the current directory.
  // Batches can overlap (a second drop while the first is still uploading), and
  // they share one progress slot: without a stamp the older batch's completion
  // would clear the newer batch's UI, and its progress events would fight for
  // the same bar. Only the newest batch may write.
  const uploadSeqRef = useRef(0);
  const startUpload = useCallback(async (items) => {
    if (!items.length || !fileBus.uploadFiles) return;
    const seq = ++uploadSeqRef.current;
    const isCurrent = () => seq === uploadSeqRef.current;
    setTransfer({ total: items.length, done: 0, current: items[0]?.file?.name || "", ratio: 0 });
    await fileBus.uploadFiles(currentPath, items, {
      onConflict: ({ file }, relativePath) => new Promise((resolve) => {
        setConflict({ name: relativePath || file.name, resolve });
      }),
      onProgress: (file, ratio) => { if (isCurrent()) setTransfer((p) => p ? { ...p, current: file.name, ratio } : p); },
      onFileDone: (file) => { if (isCurrent()) setTransfer((p) => p ? { ...p, done: p.done + 1 } : p); }
    });
    if (isCurrent()) setTransfer(null);
    onDone?.(currentPath);
  }, [fileBus, currentPath, onDone]);

  const handleDrop = useCallback(async (e) => {
    e.preventDefault();
    setDragOver(false);
    if (isBrowsing) return;
    const items = await dataTransferToItems(e.dataTransfer);
    if (items.length) { vibrate(); startUpload(items); }
  }, [isBrowsing, startUpload]);

  const handleDragOver = useCallback((e) => { e.preventDefault(); if (!isBrowsing) setDragOver(true); }, [isBrowsing]);
  const handleDragLeave = useCallback((e) => { e.preventDefault(); setDragOver(false); }, []);

  // Paste files from OS clipboard (folders aren't exposed via clipboard — files only).
  useEffect(() => {
    if (isBrowsing) return;
    const onPaste = async (e) => {
      const files = Array.from(e.clipboardData?.files || []);
      if (!files.length) return;
      const items = files.map((f) => ({ file: f, relativePath: f.name }));
      vibrate();
      startUpload(items);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isBrowsing, startUpload]);

  // App-wide download (folder arrives as .zip): survives leaving this view.
  const handleDownload = useCallback((file) => startDownload(fileBus, file), [fileBus]);

  // Mirrors the original inline handler: resolve THEN clear, never inside an
  // updater (StrictMode would double-invoke it and answer the prompt twice).
  const resolveConflict = useCallback((choice) => {
    conflict?.resolve(choice);
    setConflict(null);
  }, [conflict]);

  return {
    transfer, dragOver, conflict,
    startUpload, handleDrop, handleDragOver, handleDragLeave, handleDownload, resolveConflict
  };
}
