"use client";

import { useState, useRef, useCallback } from "react";
import { MAX_ATTACHMENT_SIZE, MAX_ATTACHMENTS, MAX_ATTACHMENTS_TOTAL_SIZE, CLIPBOARD_ATTACH_TIMEOUT, CLIPBOARD_ATTACH_MS_PER_KB } from "@/features/terminal/constants/terminalConfig";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";

// Attachment staging for the mobile input bar: pick/paste files, hold them as
// base64 until send, then push each into the host clipboard for the CLI to read.
// Extracted verbatim from MobileKeyboard.
export function useAttachments({ bus, sessionId }) {
  const { t } = useI18n();
  const [attachments, setAttachments] = useState([]);
  const attachIdRef = useRef(0);

  const fileToAttachment = useCallback((file) => new Promise((resolve) => {
    if (file.size > MAX_ATTACHMENT_SIZE) { alert(t("mobileKeyboard.fileTooLarge")); return resolve(null); }
    const reader = new FileReader();
    reader.onload = () => {
      const content = reader.result.split(",")[1];
      const isImage = file.type.startsWith("image/");
      const name = file.name || `paste_${attachIdRef.current}.${isImage ? (file.type.split("/")[1] || "png") : "bin"}`;
      resolve({ id: ++attachIdRef.current, name, type: file.type, size: file.size, content, isImage });
    };
    reader.onerror = () => { alert(t("mobileKeyboard.readFileFailed")); resolve(null); };
    reader.readAsDataURL(file);
  }), [t]);

  const addFiles = useCallback(async (files) => {
    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) return;
    // Files past the combined size cap are left out (in order), with one notice.
    let total = attachments.reduce((n, a) => n + (a.size || 0), 0);
    const picked = [];
    for (const file of Array.from(files).slice(0, room)) {
      if (total + file.size > MAX_ATTACHMENTS_TOTAL_SIZE) continue;
      total += file.size;
      picked.push(file);
    }
    if (picked.length < Math.min(files.length, room)) alert(t("mobileKeyboard.attachTotalTooLarge", { mb: MAX_ATTACHMENTS_TOTAL_SIZE / 1024 / 1024 }));
    const entries = (await Promise.all(picked.map(fileToAttachment))).filter(Boolean);
    if (entries.length) { vibrate(); setAttachments((prev) => [...prev, ...entries]); }
  }, [attachments, fileToAttachment, t]);

  const removeAttachment = useCallback((id) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  // Push one attachment into the host OS clipboard + Ctrl+V, waiting for ack so
  // the CLI reads it before the next overwrites the clipboard.
  // Resolves true only when the host says it wrote the file — a lost or refused
  // attachment must go back to the tray, not vanish with the cleared batch.
  // `onLate(att)` runs when the host's yes arrives after the wait gave up: it did land, so
  // the caller takes it back out of the tray it was returned to.
  const sendOneAttachment = useCallback((att, { onLate = null } = {}) => new Promise((resolve) => {
    let done = false;
    const finish = (landed) => { if (!done) { done = true; resolve(Boolean(landed)); } };
    if (!bus) return finish(false); // no bus (foreign pane still connecting) — keep it staged
    bus.emit("clipboard-attach", { sessionId, filename: att.name, type: att.type, content: att.content },
      (res) => {
        const ok = res?.success !== false;
        if (done && ok) onLate?.(att);
        finish(ok);
      });
    const kb = (att.content?.length || 0) / 1024;
    setTimeout(() => finish(false), CLIPBOARD_ATTACH_TIMEOUT + kb * CLIPBOARD_ATTACH_MS_PER_KB);
  }), [bus, sessionId]);

  const handleFileUpload = useCallback(async (event) => {
    vibrate();
    const files = event.target.files;
    if (files?.length) await addFiles(files);
    event.target.value = "";
  }, [addFiles]);

  // Paste on the input: attach any image/file items; let text paste fall through.
  const handleAttachPaste = useCallback((e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.kind === "file") { const f = it.getAsFile(); if (f) files.push(f); }
    }
    if (files.length) { e.preventDefault(); addFiles(files); }
  }, [addFiles]);

  return {
    attachments, setAttachments,
    addFiles, removeAttachment, sendOneAttachment, handleFileUpload, handleAttachPaste
  };
}
