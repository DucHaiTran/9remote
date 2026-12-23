"use client";

import { useEffect, useReducer } from "react";
import { useI18n } from "@/shared/i18n";
import { createPanelLoader } from "@/shared/lib/panelLoader";
import Button from "./Button";
import Spinner from "./Spinner";

const MESSAGE_KEY = { failed: "common.panelOffline", broken: "common.panelBroken", stale: "common.panelStale" };

function PanelFallback({ loader, onLeave }) {
  const { t } = useI18n();
  const status = loader.status();
  const messageKey = MESSAGE_KEY[status];
  if (!messageKey) return <div className="w-full h-full flex items-center justify-center bg-bg"><Spinner /></div>;
  const stale = status === "stale";
  return (
    <div role="alert" className="w-full h-full flex flex-col items-center justify-center gap-4 p-6 text-center bg-bg">
      <p className="text-sm text-text-muted max-w-xs">{t(messageKey)}</p>
      <div className="flex gap-2">
        {onLeave && <Button size="sm" variant="secondary" onClick={() => onLeave()}>{t("common.back")}</Button>}
        <Button size="sm" onClick={() => (stale ? loader.reload() : loader.start())}>
          {t(stale ? "common.panelReload" : "common.retry")}
        </Button>
      </div>
    </div>
  );
}

/** Like React.lazy, but a failed load can be retried in place; `.preload()` fetches the code early. */
export function lazyPanel(load) {
  const loader = createPanelLoader(load);

  function LazyPanel(props) {
    const [, repaint] = useReducer((n) => n + 1, 0);
    const Component = loader.component();
    const ready = !!Component;

    useEffect(() => {
      if (ready) return;
      const unsubscribe = loader.subscribe(repaint);
      const retry = () => loader.start();
      // A background load can finish between this render and the subscription.
      if (loader.component()) repaint();
      else retry();
      window.addEventListener("online", retry);
      return () => {
        window.removeEventListener("online", retry);
        unsubscribe();
      };
    }, [ready]);

    return Component ? <Component {...props} /> : <PanelFallback loader={loader} onLeave={props.onClose || props.onBack} />;
  }

  LazyPanel.preload = () => loader.start();
  return LazyPanel;
}
