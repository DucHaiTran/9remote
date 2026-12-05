"use client";

import { useCallback, useState } from "react";
import ConfirmDialog from "@/shared/components/ui/ConfirmDialog";
import { useI18n } from "@/shared/i18n";
import { useTerminalStore } from "@/shared/stores/terminalStore";
import { connForSession } from "@/shared/transport/hostConn";
import { isChatEngine } from "@/features/terminal/lib/modeSwitch";
import { vibrate } from "@/shared/utils/vibration";

const DELETE_HISTORY_ACK_MS = 12000;

// What deleting the conversation of open tab `sessionId` leaves behind: a chat tab (or a CLI
// whose engine has a chat UI) becomes an empty chat, any other CLI exits to its shell.
export function openDeleteTarget(sessionId, rowAgent = null, foregroundAgent) {
  const tabAgent = useTerminalStore.getState().agentBySession?.[sessionId] || null;
  const ui = Boolean(tabAgent?.endsWith("-ui"));
  const agent = ui ? tabAgent : (foregroundAgent !== undefined ? foregroundAgent : (rowAgent || tabAgent));
  return { sessionId, ui, agent, toUi: ui || isChatEngine(agent) };
}

// Delete a past conversation from any history list, or the one an open tab runs (two confirms,
// the host exits its CLI first). Render `dialogs` once in the caller.
export function useConversationDelete() {
  const { t } = useI18n();
  const [openAsk, setOpenAsk] = useState(null);
  const [openFinal, setOpenFinal] = useState(null);
  const [plainAsk, setPlainAsk] = useState(null);

  const requestOpenDelete = useCallback((target) => { vibrate(); setOpenAsk(target); }, []);
  // `run` does the delete (the caller owns its bus and list); asked once.
  const requestPlainDelete = useCallback((row, run) => { vibrate(); setPlainAsk({ row, run }); }, []);

  const finishOpenDelete = () => {
    const { sessionId: id, ui, agent, toUi } = openFinal || {};
    if (!id) return;
    // A host without this handler never answers; say so instead of doing nothing.
    let answered = false;
    setTimeout(() => { if (!answered) alert(t("sessions.deleteHistoryNoAnswer")); }, DELETE_HISTORY_ACK_MS);
    connForSession(id).bus?.emit("deleteSessionConversation", { sessionId: id }, (res) => {
      answered = true;
      if (!res?.success) { alert(res?.error || t("sessions.deleteHistoryFailed")); return; }
      const store = useTerminalStore.getState();
      store.invalidateAgentHistory?.();
      if (ui || res.ui) store.newChatFor?.(id);
      else if (toUi) store.newChatFor?.(id, agent);
    });
  };

  const dialogs = (
    <>
      <ConfirmDialog
        isOpen={Boolean(openAsk)}
        onClose={() => setOpenAsk(null)}
        onConfirm={() => setOpenFinal(openAsk)}
        title={t("sessions.deleteHistoryClose")}
        message={openAsk?.ui
          ? t("sessions.deleteHistoryMessageUi")
          : openAsk?.toUi ? t("sessions.deleteHistoryMessageCliToUi") : t("sessions.deleteHistoryMessageCli")}
        confirmText={t("common.delete")}
      />
      <ConfirmDialog
        isOpen={Boolean(openFinal)}
        focusCancel
        onClose={() => setOpenFinal(null)}
        onConfirm={finishOpenDelete}
        title={t("sessions.deleteHistoryFinalTitle")}
        message={t("sessions.deleteHistoryFinalMessage")}
        confirmText={t("sessions.deleteHistoryFinalConfirm")}
      />
      <ConfirmDialog
        isOpen={Boolean(plainAsk)}
        onClose={() => setPlainAsk(null)}
        onConfirm={() => plainAsk?.run?.()}
        title={t("agentHistory.deleteTitle")}
        message={t("agentHistory.deleteMessage", { title: plainAsk?.row?.title || t("agentHistory.untitled") })}
      />
    </>
  );

  return { requestOpenDelete, requestPlainDelete, dialogs };
}
