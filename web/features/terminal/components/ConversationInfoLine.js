"use client";

import { useEffect, useState } from "react";
import { formatMegabytes } from "@/shared/utils/formatters";

// Session menus' caption: the agent conversation this pane is on ("56bd6507 · 104 MB").
// Asked of the host on open — only it can see the transcript file.
const SHORT_ID_LENGTH = 8;

export default function ConversationInfoLine({ bus, sessionId }) {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    if (!bus?.emit || !sessionId) return;
    let live = true;
    bus.emit("getSessionConversationInfo", { sessionId }, (res) => {
      if (live && res?.success && res.conversationId) setInfo(res);
    });
    return () => { live = false; };
  }, [bus, sessionId]);

  if (!info) return null;
  const size = formatMegabytes(info.size);
  return (
    <div
      className="px-2.5 pt-1 pb-1.5 mb-0.5 text-[10px] font-mono text-text-subtle border-b border-border-subtle truncate"
      title={info.conversationId}
    >
      {info.conversationId.slice(0, SHORT_ID_LENGTH)}{size ? ` · ${size}` : ""}
    </div>
  );
}
