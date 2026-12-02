"use client";

import { useMemo } from "react";
import { useFleetStore } from "@/shared/stores/fleetStore";
import { orderedHostsOf } from "@/features/hosts/lib/fleetTree";
import { WEB_VERSION } from "@/shared/constants/appVersion";

// The install and its web build, then every host this browser knows with the version it
// last reported — the web is one thing, hosts are many, so no single "host version".
// A host's own version is also captioned in its row/workspace/session menus.
export default function VersionLines({ appName, className = "" }) {
  const hostsMap = useFleetStore((s) => s.hosts);
  const currentKey = useFleetStore((s) => s.currentKey);
  // orderedHostsOf may add a bare "main" placeholder before the list loads; it says nothing.
  const hosts = useMemo(() => orderedHostsOf(Object.values(hostsMap), currentKey).filter((h) => h.label || h.version), [hostsMap, currentKey]);
  return (
    <div className={`text-text-muted text-xs leading-snug min-w-0 ${className}`}>
      {appName && <p className="text-text truncate">{appName}</p>}
      <p className="truncate">Web: {WEB_VERSION}</p>
      {hosts.map((h) => (
        <p key={h.key} className="truncate" title={h.label || h.key}>
          {h.label || "Local"}: {h.version || "?"}
        </p>
      ))}
    </div>
  );
}
