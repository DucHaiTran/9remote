import { copyText } from "@/shared/utils/clipboard";

// The agent's conversation id when the terminal has one (what `--resume` takes), else the terminal's own id.
export function copySessionId(bus, sessionId, knownConversationId) {
  if (knownConversationId || !bus?.emit) return copyText(knownConversationId || sessionId).catch(() => {});
  bus.emit("getSessionConversationInfo", { sessionId }, (res) => {
    copyText(res?.conversationId || sessionId).catch(() => {});
  });
}
