"use client";

import { useAppName } from "@/shared/hooks/useAppName";
import { appVariant } from "@/shared/constants/appName";
import { WEB_VERSION } from "@/shared/constants/appVersion";

// Install tag + this web build's version (e.g. "W 3.0.106"), beside the brand on mobile and desktop.
export default function WebVersionBadge({ className = "text-[10px] px-1.5 py-0.5" }) {
  const appName = useAppName();
  return (
    <span title={appName} className={`font-semibold rounded-full bg-brand-500/15 text-brand-500 flex-shrink-0 whitespace-nowrap ${className}`}>
      {appVariant(appName)} {WEB_VERSION}
    </span>
  );
}
