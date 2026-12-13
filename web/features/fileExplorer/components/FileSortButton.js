"use client";

import { useState } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown } from "@/shared/components/ui/Icon";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { useFileSortStore, FILE_SORT_KEYS, useFileColumnsStore, FILE_COLUMN_KEYS } from "../lib/fileSort";
import { Check } from "@/shared/components/ui/Icon";

const LABEL_KEYS = { name: "files.sortName", modified: "files.sortModified", size: "files.sortSize" };
const COLUMN_LABEL_KEYS = { size: "files.sortSize", modified: "files.sortModified", created: "files.propCreated", permissions: "files.propPermissions", git: "files.columnGit", folderSizes: "files.columnFolderSizes", wrapNamesMobile: "files.wrapNames", wrapNamesDesktop: "files.wrapNames" };

// Sort picker for file lists (name / date modified / size, each both ways) and the
// switches for which columns the lists show.
// wrapKey: which layout's name-wrapping switch this list owns (phone list vs desktop tree).
export default function FileSortButton({ size = 14, className = "", wrapKey = "wrapNamesDesktop" }) {
  const { t } = useI18n();
  const sortKey = useFileSortStore((s) => s.key);
  const dir = useFileSortStore((s) => s.dir);
  const pick = useFileSortStore((s) => s.pick);
  const columns = useFileColumnsStore((s) => s.columns);
  const toggleColumn = useFileColumnsStore((s) => s.toggle);
  const [open, setOpen] = useState(false);
  const Arrow = dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <div className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => { vibrate(); setOpen((v) => !v); }}
        className={className || "p-1 rounded text-text-muted hover:text-text hover:bg-surface-2"}
        title={t("files.sortBy")}
        aria-label={t("files.sortBy")}
      >
        <ArrowUpDown size={size} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-50 menu-popover min-w-[170px] py-1 pop-in">
            <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-text-muted">{t("files.sortBy")}</div>
            {FILE_SORT_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => { vibrate(); pick(k); }}
                className={`w-full px-3 py-2 text-left text-sm flex items-center gap-2 hover:bg-surface-2 ${k === sortKey ? "text-text font-medium" : "text-text-muted"}`}
              >
                <span className="flex-1">{t(LABEL_KEYS[k])}</span>
                {k === sortKey && <Arrow size={14} />}
              </button>
            ))}
            <div className="mt-1 border-t border-border-subtle px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-text-muted">{t("files.columns")}</div>
            {[...FILE_COLUMN_KEYS, "folderSizes", wrapKey].map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => { vibrate(); toggleColumn(k); }}
                className="w-full px-3 py-2 text-left text-sm flex items-center gap-2 hover:bg-surface-2 text-text"
              >
                <span className={`w-4 h-4 rounded-[3px] border flex items-center justify-center ${columns[k] ? "bg-brand-500 border-brand-500 text-white" : "border-border"}`}>
                  {columns[k] && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="flex-1">{t(COLUMN_LABEL_KEYS[k])}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
