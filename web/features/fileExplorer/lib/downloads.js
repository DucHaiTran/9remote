"use client";

import { create } from "zustand";
import { saveBlob, saveUrl } from "@/shared/lib/saveBlob";
import { DOWNLOAD_ERROR_SHOW_MS } from "@/features/fileExplorer/constants/fileExplorer";

// App-wide downloads: the transfer lives here, not in the Files view, so leaving
// the view (another session, another tab) neither stops it nor hides its progress.
export const useDownloadsStore = create((set) => ({
  items: [], // { id, name, ratio, error, cancel }
  patch: (id, next) => set((s) => ({ items: s.items.map((d) => (d.id === id ? { ...d, ...next } : d)) })),
  remove: (id) => set((s) => ({ items: s.items.filter((d) => d.id !== id) }))
}));

let seq = 0;

/**
 * Download a host file (folder → .zip) and save it on this device. Preferred: a host
 * HTTP link the device's own download manager fetches (straight to disk, resumable,
 * its own progress UI). Fallback: the in-page transfer over the bus.
 */
export async function startDownload(fileBus, file) {
  if (!fileBus?.downloadFile) return;
  const link = fileBus.downloadLink ? await fileBus.downloadLink(file.path) : null;
  if (link?.success && saveUrl(link.url, link.name || file.name, link.mime)) return;
  const id = ++seq;
  const { patch, remove } = useDownloadsStore.getState();
  const fail = (e) => {
    patch(id, { error: e?.message || "Download failed", cancel: null });
    setTimeout(() => remove(id), DOWNLOAD_ERROR_SHOW_MS);
  };
  useDownloadsStore.setState((s) => ({ items: [...s.items, { id, name: file.name, ratio: 0, error: null, cancel: null }] }));
  const handle = fileBus.downloadFile(file.path, {
    onSave: (blob, meta) => saveBlob(blob, meta?.fileName || file.name).then(() => remove(id), fail),
    onProgress: (ratio) => patch(id, { ratio }),
    onError: (e) => (e?.message === "Cancelled" ? remove(id) : fail(e))
  });
  if (handle?.cancel) patch(id, { cancel: handle.cancel });
}
