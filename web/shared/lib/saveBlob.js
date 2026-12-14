import { SHELL_BRIDGE, inNativeShell } from "./nativeShell";

// Base64 chunks must start on a 3-byte boundary so each decodes on its own.
const SHELL_CHUNK_BYTES = 3 * 256 * 1024;

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// The Android shell's WebView ignores <a download> on a blob, so the file is streamed
// through the bridge into Downloads. Older shells lack the bridge and use the anchor.
async function saveViaShell(shell, blob, name) {
  const id = shell.saveBegin(name, blob.type || "");
  if (!id) throw new Error("Could not create the file in Downloads");
  try {
    for (let at = 0; at < blob.size; at += SHELL_CHUNK_BYTES) {
      if (!shell.saveChunk(id, await toBase64(blob.slice(at, at + SHELL_CHUNK_BYTES)))) throw new Error("Write failed");
    }
  } catch (err) {
    shell.saveAbort(id);
    throw err;
  }
  if (!shell.saveEnd(id)) throw new Error("Could not finish the file in Downloads");
}

/**
 * Hand a host download URL to this device's own downloader: Android DownloadManager in
 * the app, the browser's download manager elsewhere. False when the app shell predates
 * the bridge (its WebView can't download a link) — the caller falls back to saveBlob.
 */
export function saveUrl(url, name, mime) {
  const shell = inNativeShell() ? window[SHELL_BRIDGE] : null;
  if (shell) return shell.downloadUrl ? !!shell.downloadUrl(url, name, mime || "") : false;
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/** Save a downloaded blob on this device: the browser's download, or the app's Downloads folder. */
export async function saveBlob(blob, name) {
  const shell = inNativeShell() ? window[SHELL_BRIDGE] : null;
  if (shell?.saveBegin) return saveViaShell(shell, blob, name);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked late: some browsers start reading the blob after click() returns.
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
