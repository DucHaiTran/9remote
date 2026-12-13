"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Copy } from "@/shared/components/ui/Icon";
import { copyText } from "@/shared/utils/clipboard";
import { formatDateTime } from "@/shared/utils/formatters";
import { vibrate } from "@/shared/utils/vibration";
import { useI18n } from "@/shared/i18n";
import { rememberFolderSize } from "../lib/folderSizes";

// Everything the host's stat knows about one file or folder, read when the dialog opens.
export default function FilePropertiesDialog({ file, fileBus, onClose }) {
  const { t } = useI18n();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!file?.path || !fileBus?.getFileProperties) return;
    let live = true;
    fileBus.getFileProperties(file.path).then((res) => {
      if (!live) return;
      if (res?.success) {
        setInfo(res);
        if (res.type === "folder" && res.size != null) rememberFolderSize(res.path, res.size, res.sizePartial);
      }
      else setError(res?.error || "Failed");
    });
    return () => { live = false; };
  }, [file?.path, fileBus]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!file || typeof document === "undefined") return null;
  const typeLabel = info ? (info.type === "folder" ? t("files.typeFolder") : t("files.typeFile")) + (info.isSymlink ? " (symlink)" : "") : "";
  const rows = info ? [
    [t("files.propName"), info.name],
    [t("files.propPath"), info.path, true],
    [t("files.propType"), typeLabel],
    info.linkTarget && [t("files.propLinkTarget"), info.linkTarget, true],
    info.size != null && [t("files.propSize"), `${info.sizePartial ? "≥ " : ""}${info.sizeFormatted} (${info.size.toLocaleString()} bytes)`],
    info.itemCount != null && [t("files.propItems"), info.fileCount != null
      ? t("files.propItemsDetail", { items: info.itemCount, files: info.fileCount.toLocaleString(), folders: info.folderCount.toLocaleString() })
      : String(info.itemCount)],
    [t("files.propModified"), formatDateTime(info.modified)],
    info.created && [t("files.propCreated"), formatDateTime(info.created)],
    [t("files.propAccessed"), formatDateTime(info.accessed)],
    [t("files.propPermissions"), `${info.mode} · uid ${info.uid} · gid ${info.gid}`]
  ].filter(Boolean) : [];

  return createPortal(
    <div className="modal-overlay z-[80]">
      <div className="absolute inset-0 scrim fade-in" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative card-elev max-w-md w-full my-auto flex flex-col pop-in">
        <div className="px-5 py-4 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-text truncate">{t("files.properties")}</h3>
          <button onClick={onClose} className="p-2 text-text-muted hover:text-text hover:bg-surface-2 rounded-brand" aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </div>
        <div className="px-5 pb-5 text-sm">
          {error ? (
            <div className="text-red-400">{error}</div>
          ) : !info ? (
            <div className="text-text-muted">{t("common.loading")}</div>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              {rows.map(([label, value, copyable]) => (
                <div key={label} className="contents">
                  <dt className="text-text-muted whitespace-nowrap">{label}</dt>
                  <dd className="text-text min-w-0 break-all flex items-start gap-1.5 select-text">
                    <span className="flex-1 min-w-0 font-mono text-[12.5px]">{value}</span>
                    {copyable && (
                      <button type="button" onClick={() => { vibrate(); copyText(value).catch(() => {}); }} className="shrink-0 p-0.5 text-text-muted hover:text-text" aria-label={t("files.copyPath")}>
                        <Copy size={13} />
                      </button>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
