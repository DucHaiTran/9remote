"use client";

import { Braces } from "@/shared/components/ui/Icon";
import { useAiStore } from "@/shared/stores/aiStore";

// Corner mark on a Claude UI icon whose conversation runs in Code Mode. Known once the
// pane has hydrated (the host's init carries codeMode); renders nothing until then.
export default function CodeModeBadge({ sessionId }) {
  const on = useAiStore((s) => s.bySession[sessionId]?.metadata?.codeMode === true);
  if (!on) return null;
  return (
    <span
      title="Code Mode"
      className="absolute -right-1 -bottom-1 w-[10px] h-[10px] rounded-[2px] flex items-center justify-center bg-brand-500 text-white"
    >
      <Braces size={8} strokeWidth={3} />
    </span>
  );
}
