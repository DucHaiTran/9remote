"use client";

import { memo, useEffect, useRef } from "react";
import { ListTree } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { vibrate } from "@/shared/utils/vibration";
import { ModalShell } from "./modals/ModalShell";
import { PROMPT_OUTLINE } from "../constants";

// Every prompt of the chat as a list; picking one jumps to it.
export const PromptOutlineModal = memo(function PromptOutlineModal({ entries, activeId, onJump, onClose }) {
  const { t } = useI18n();
  const prompts = entries;
  const activeRef = useRef(null);

  useEffect(() => { activeRef.current?.scrollIntoView({ block: "center" }); }, []);

  return (
    <ModalShell
      icon={<ListTree size={14} />}
      title={t("sessions.promptOutline")}
      subtitle={t("sessions.promptCount", { count: prompts.length })}
      maxWidth="max-w-xl"
      onClose={onClose}
    >
      <div className="p-3 flex-1 overflow-y-auto flex flex-col gap-0.5 custom-scrollbar">
        {prompts.map((p, i) => {
          const isActive = p.id === activeId;
          return (
            <div
              key={p.id}
              ref={isActive ? activeRef : undefined}
              onClick={() => { vibrate(); onJump?.(p.id); onClose?.(); }}
              className={`modal-row items-start ${isActive ? "modal-row-active" : ""}`}
            >
              <span className="shrink-0 w-6 text-right text-[10px] font-mono text-text-subtle pt-0.5">{i + 1}</span>
              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className="text-xs text-text break-words line-clamp-3">{p.prompt}</span>
                {p.reply && <span className="text-[11px] text-text-muted truncate">{p.reply}</span>}
              </span>
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
});
