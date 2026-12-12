"use client";

import { formatModifiedStamp } from "@/shared/utils/formatters";
import { useFileColumnsStore } from "../lib/fileSort";

// Fixed-width cells after a file's name, in a set order, so every row lines up:
// size (left-aligned) · modified · created · permissions. Hidden columns take no room.
export default function FileColumns({ file, textCls = "text-[10px]" }) {
  const columns = useFileColumnsStore((s) => s.columns);
  const cell = `shrink-0 ${textCls} text-text-subtle tabular-nums whitespace-nowrap`;
  return (
    <>
      {columns.size && <span className={`${cell} w-[7.5ch] text-left pl-1`}>{file.type === "folder" ? "" : file.sizeFormatted || ""}</span>}
      {columns.modified && <span className={`${cell} w-[10.5ch] text-right`} title="Modified">{formatModifiedStamp(file.modified)}</span>}
      {columns.created && <span className={`${cell} w-[10.5ch] text-right`} title="Created">{formatModifiedStamp(file.created)}</span>}
      {columns.permissions && <span className={`${cell} w-[4ch] text-right font-mono`} title="Permissions">{file.mode || ""}</span>}
    </>
  );
}
