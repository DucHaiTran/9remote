"use client";

// Pasting an image straight into a terminal, as on the host itself: the image goes to
// the host's OS clipboard and the host presses the CLI's paste key, so Claude Code (or
// Codex) shows "[Image #1]". The browser's clipboard never reaches the host otherwise.
import { MAX_ATTACHMENT_SIZE, CLIPBOARD_ATTACH_TIMEOUT } from "../constants/terminalConfig";

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// One at a time: the host's clipboard holds one image, and the CLI must read it first.
export async function sendImagesToHost(bus, sessionId, blobs) {
  for (const [i, blob] of blobs.entries()) {
    if (!blob || blob.size > MAX_ATTACHMENT_SIZE) continue;
    const type = blob.type || "image/png";
    const content = await toBase64(blob);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, CLIPBOARD_ATTACH_TIMEOUT);
      bus.emit("clipboard-attach", { sessionId, filename: `paste_${Date.now()}_${i}.${type.split("/")[1] || "png"}`, type, content }, () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

const imagesIn = (dataTransfer) => Array.from(dataTransfer?.items || [])
  .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
  .map((it) => it.getAsFile())
  .filter(Boolean);

/**
 * Ctrl/Cmd+V with an image in the browser's clipboard (the paste event), and Alt+V —
 * Claude Code's image-paste key on Windows — which reads the clipboard directly where
 * the browser allows it. Text pastes are left to xterm.
 */
export function attachImagePaste(container, getBus, sessionId) {
  if (!container) return () => {};
  const onPaste = (e) => {
    const images = imagesIn(e.clipboardData);
    const bus = getBus();
    if (!images.length || !bus) return;
    e.preventDefault();
    e.stopPropagation();
    sendImagesToHost(bus, sessionId, images);
  };
  const onKeyDown = (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.key?.toLowerCase() !== "v") return;
    const bus = getBus();
    if (!bus || !navigator.clipboard?.read) return;
    // Held until we know: an image goes to the host, anything else falls back to Alt+V.
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.read().then(async (items) => {
      const blobs = [];
      for (const item of items) {
        const type = item.types.find((ty) => ty.startsWith("image/"));
        if (type) blobs.push(await item.getType(type));
      }
      if (blobs.length) return sendImagesToHost(bus, sessionId, blobs);
      bus.emit("input", { sessionId, data: "\x1bv" });
    }).catch(() => bus.emit("input", { sessionId, data: "\x1bv" }));
  };
  container.addEventListener("paste", onPaste, true);
  container.addEventListener("keydown", onKeyDown, true);
  return () => {
    container.removeEventListener("paste", onPaste, true);
    container.removeEventListener("keydown", onKeyDown, true);
  };
}
