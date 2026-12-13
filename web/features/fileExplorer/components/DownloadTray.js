"use client";

import { X, Loader2 } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/i18n";
import { useDownloadsStore } from "@/features/fileExplorer/lib/downloads";

// Floating progress for every running download, shown over any view.
export default function DownloadTray() {
  const { t } = useI18n();
  const items = useDownloadsStore((s) => s.items);
  if (!items.length) return null;
  return (
    <div
      className="fixed left-2 right-2 md:left-auto md:w-80 z-[60] flex flex-col gap-1"
      style={{ bottom: "calc(72px + env(safe-area-inset-bottom, 0px))" }}
    >
      {items.map((d) => (
        <div key={d.id} className="bg-surface border border-border rounded-brand shadow-lg px-3 py-2 text-xs text-text flex items-center gap-2">
          {d.error
            ? <span className="truncate flex-1 text-red-400">{d.name}: {d.error}</span>
            : <>
                <Loader2 className="animate-spin flex-shrink-0" size={14} />
                <span className="truncate flex-1">{t("menu.downloading")}: {d.name}</span>
                <span className="tabular-nums text-text-subtle">{Math.round((d.ratio || 0) * 100)}%</span>
                <div className="w-14 h-1.5 bg-surface-2 rounded-full overflow-hidden flex-shrink-0">
                  <div className="h-full bg-brand-500 transition-all" style={{ width: `${Math.round((d.ratio || 0) * 100)}%` }} />
                </div>
              </>}
          {d.cancel && (
            <button type="button" aria-label={t("common.cancel")} onClick={d.cancel} className="p-0.5 text-text-subtle hover:text-text flex-shrink-0">
              <X size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
