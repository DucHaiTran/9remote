"use client";

import { formatDateTime } from "@/shared/utils/formatters";

// A history row's session id on its own line under the name. Cut at the END, so the
// leading block (e.g. "56bd6507" of a UUID) — the part people quote — always shows.
// `meta` (age · size · cost) sits at the right end of that same line; `at` adds the
// exact last-activity time on the line below.
export default function SessionIdLine({ id, at = 0, meta = null, className = "" }) {
  const when = formatDateTime(at);
  if (!id && !when && !meta) return null;
  return (
    <>
      <span className={`flex items-baseline gap-2 min-w-0 font-mono text-[10px] leading-tight text-text-subtle ${className}`}>
        <span className="flex-1 min-w-0 truncate" title={id || undefined}>{id}</span>
        {meta && <span className="shrink-0 whitespace-nowrap tabular-nums">{meta}</span>}
      </span>
      {when && (
        <span className="block min-w-0 truncate font-mono text-[10px] leading-tight text-text-subtle tabular-nums">
          {when}
        </span>
      )}
    </>
  );
}
