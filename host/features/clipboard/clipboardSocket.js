// 2-way text clipboard sync between host OS and web client.
// Host clipboard changes come from the shared watcher; web copy/cut pushes back.
// `lastText` cache on both ends prevents echo loops.
import { setClipboardText } from "../../lib/clipboardSystem.js";
import { subscribeClipboard } from "../../lib/clipboardWatcher.js";

export function setupClipboardHandlers(socket) {
  let lastText = null;

  const unsubscribe = subscribeClipboard((text) => {
    if (text === lastText) return;
    lastText = text;
    socket.emit("clipboard:sync", { text, origin: "host" });
  });

  socket.on("clipboard:set", async ({ text, origin }) => {
    if (typeof text !== "string") return;
    if (text === lastText) return; // echo back from our own push
    try {
      await setClipboardText(text);
      lastText = text; // cache so the next change event doesn't re-push it
    } catch (e) {
      console.error("[clipboard] set failed:", e.message);
    }
  });

  socket.on("disconnect", unsubscribe);
}
