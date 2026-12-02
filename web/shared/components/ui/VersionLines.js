"use client";

import { useFleetStore } from "@/shared/stores/fleetStore";
import { WEB_VERSION } from "@/shared/constants/appVersion";

// Which install, then the web build and the host it is talking to, one per line, so the
// two numbers can't be mistaken for each other. The host is the one this window is
// connected to (the host tree's main host); its version arrives with the connection.
export default function VersionLines({ appName, hostVersion = null, className = "" }) {
  const hostLabel = useFleetStore((s) => s.hosts[s.currentKey]?.label || null);
  return (
    <div className={`text-text-muted text-xs leading-snug min-w-0 ${className}`}>
      {appName && <p className="text-text truncate">{appName}</p>}
      <p className="truncate">Web: {WEB_VERSION}</p>
      {hostVersion && <p className="truncate" title={hostLabel || undefined}>Host: {hostVersion}{hostLabel ? ` · ${hostLabel}` : ""}</p>}
    </div>
  );
}
