import { create } from "zustand";

// How file lists are ordered (shared by the mobile list and the desktop tree), remembered
// per browser. Folders always come first; size sorts folders by name (no size known).
const STORAGE_KEY = "9remote:fileSort";
export const FILE_SORT_KEYS = ["name", "modified", "size"];

function readSort() {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (v && FILE_SORT_KEYS.includes(v.key) && (v.dir === "asc" || v.dir === "desc")) return v;
  } catch {}
  return { key: "name", dir: "asc" };
}

export const useFileSortStore = create((set) => ({
  ...(typeof window === "undefined" ? { key: "name", dir: "asc" } : readSort()),
  // Picking the active key flips its direction; a new key starts at its natural order.
  pick: (key) => set((s) => {
    const next = s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {}
    return next;
  })
}));

// Which right-hand columns file lists show, remembered per browser.
const COLUMNS_KEY = "9remote:fileColumns";
export const FILE_COLUMN_KEYS = ["size", "modified", "created", "permissions", "git"];
// wrapNames*: show a long name whole over several lines — on by default in the phone list, off in the desktop tree.
const DEFAULT_COLUMNS = { size: true, modified: true, created: false, permissions: false, git: true, folderSizes: false, wrapNamesMobile: true, wrapNamesDesktop: false };

function readColumns() {
  try {
    const v = JSON.parse(localStorage.getItem(COLUMNS_KEY) || "null");
    if (v && typeof v === "object") return { ...DEFAULT_COLUMNS, ...v };
  } catch {}
  return DEFAULT_COLUMNS;
}

export const useFileColumnsStore = create((set) => ({
  columns: typeof window === "undefined" ? DEFAULT_COLUMNS : readColumns(),
  toggle: (key) => set((s) => {
    const columns = { ...s.columns, [key]: !s.columns[key] };
    try { localStorage.setItem(COLUMNS_KEY, JSON.stringify(columns)); } catch {}
    return { columns };
  })
}));

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// `sizeOf` lets folder sizes (measured separately) take part in a size sort.
export function sortFiles(files, { key, dir }, sizeOf = null) {
  if (!Array.isArray(files)) return files;
  const sign = dir === "desc" ? -1 : 1;
  const byName = (a, b) => collator.compare(a.name, b.name);
  return [...files].sort((a, b) => {
    const af = a.type === "folder", bf = b.type === "folder";
    if (af !== bf) return af ? -1 : 1;
    if (key === "modified") return sign * (((a.modified || 0) - (b.modified || 0)) || byName(a, b));
    if (key === "size") {
      const as = af ? sizeOf?.(a) : a.size, bs = bf ? sizeOf?.(b) : b.size;
      // Folders without a known size stay by name, after the measured ones.
      if (af && (as == null || bs == null)) return as == null && bs == null ? byName(a, b) : as == null ? 1 : -1;
      return sign * (((as || 0) - (bs || 0)) || byName(a, b));
    }
    return sign * byName(a, b);
  });
}
