"use client";

import Icon from "@/shared/components/ui/Icon";
import { QUICK_KEY_ICONS } from "../constants/terminalConfig";

// A pool key's face: its icon (with a ^ or ⇧ prefix when it has one), else its label.
export default function KeyFace({ keyDef, size = 16, className = "" }) {
  const face = QUICK_KEY_ICONS[keyDef.id];
  if (!face) return <span className={`truncate ${className}`}>{keyDef.label}</span>;
  if (typeof face === "string") return <Icon name={face} size={size} />;
  return (
    <span className="inline-flex items-center">
      <span className="leading-none">{face.prefix}</span>
      <Icon name={face.icon} size={size} />
    </span>
  );
}
