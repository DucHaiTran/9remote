import { useEffect } from "react";
import { create } from "zustand";

// Folder sizes the host measured (list column or Properties), kept for the tab's life.
// Requests go one at a time — each walks a whole tree on the host.
const FOLDER_SIZE_CLIENT_TTL_MS = 10 * 60_000;

export const useFolderSizeStore = create((set) => ({
  sizes: {}, // path → { size, partial, at }
  put: (path, entry) => set((s) => ({ sizes: { ...s.sizes, [path]: { ...entry, at: Date.now() } } }))
}));

const queue = [];
const queued = new Set();
let running = false;

async function drain() {
  if (running) return;
  running = true;
  while (queue.length) {
    const { path, fileBus } = queue.shift();
    queued.delete(path);
    const res = await fileBus.getFolderSize(path);
    if (res?.success) useFolderSizeStore.getState().put(path, { size: res.size, partial: res.partial });
  }
  running = false;
}

function fresh(path) {
  const hit = useFolderSizeStore.getState().sizes[path];
  return hit && Date.now() - hit.at < FOLDER_SIZE_CLIENT_TTL_MS;
}

// Ask for the size of every listed folder not known yet. Sizes the host sent with the
// list (already cached there) are taken as they are.
export function useFolderSizes(files, fileBus, enabled) {
  useEffect(() => {
    if (!Array.isArray(files)) return;
    const put = useFolderSizeStore.getState().put;
    for (const f of files) {
      if (f.type !== "folder") continue;
      if (f.folderSize != null && !fresh(f.path)) put(f.path, { size: f.folderSize, partial: !!f.folderSizePartial });
      if (!enabled || !fileBus?.getFolderSize || fresh(f.path) || queued.has(f.path)) continue;
      queued.add(f.path);
      queue.push({ path: f.path, fileBus });
    }
    if (enabled) drain();
  }, [files, fileBus, enabled]);
}

// Properties already measured this folder: keep it for the list.
export function rememberFolderSize(path, size, partial) {
  useFolderSizeStore.getState().put(path, { size, partial: !!partial });
}
