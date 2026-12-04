"use client";

// A history row's session id on its own line under the name. Cut at the END, so the
// leading block (e.g. "56bd6507" of a UUID) — the part people quote — always shows.
export default function SessionIdLine({ id, className = "" }) {
  if (!id) return null;
  return (
    <span
      className={`block min-w-0 truncate font-mono text-[10px] leading-tight text-text-subtle ${className}`}
      title={id}
    >
      {id}
    </span>
  );
}
