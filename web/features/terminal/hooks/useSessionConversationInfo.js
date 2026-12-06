"use client";

import { useEffect, useState } from "react";
import { connOf } from "@/shared/transport/hostConn";
import { CONVERSATION_INFO_RETRY_MS, CONVERSATION_INFO_REFRESH_MS } from "../constants/terminalConfig";

// The conversation a terminal/chat is on (last activity, transcript size), asked of its
// host; refreshKey (the row's status) re-asks when a turn ends.
export function useSessionConversationInfo(hostKey, sessionId, refreshKey) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    let timer = null;
    const ask = () => {
      const bus = connOf(hostKey || null).bus;
      // Bus not open yet (page load, reconnect): try again shortly instead of giving up.
      if (!bus) { timer = setTimeout(ask, CONVERSATION_INFO_RETRY_MS); return; }
      bus.emit("getSessionConversationInfo", { sessionId }, (res) => {
        if (!live) return;
        if (res?.success) setInfo(res.conversationId ? res : null);
        timer = setTimeout(ask, res?.success ? CONVERSATION_INFO_REFRESH_MS : CONVERSATION_INFO_RETRY_MS);
      });
    };
    ask();
    return () => { live = false; clearTimeout(timer); };
  }, [hostKey, sessionId, refreshKey]);
  return info;
}
