// Format timestamp to relative time (e.g. "2 hours ago")
export function formatRelativeTime(timestamp) {
  const now = Date.now();
  const diff = now - timestamp;
  
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  
  if (years > 0) return `${years} year${years > 1 ? "s" : ""} ago`;
  if (months > 0) return `${months} month${months > 1 ? "s" : ""} ago`;
  if (days > 0) return `${days} day${days > 1 ? "s" : ""} ago`;
  if (hours > 0) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  if (minutes > 0) return `${minutes} minute${minutes > 1 ? "s" : ""} ago`;
  if (seconds > 0) return `${seconds} second${seconds > 1 ? "s" : ""} ago`;
  
  return "just now";
}

// Mask API key for security (show prefix and suffix only)
export function maskApiKey(apiKey) {
  if (!apiKey) return "";
  
  const prefixLength = 8;
  const suffixLength = 6;
  
  if (apiKey.length <= prefixLength + suffixLength) {
    return apiKey;
  }
  
  const prefix = apiKey.substring(0, prefixLength);
  const suffix = apiKey.substring(apiKey.length - suffixLength);
  const maskedPart = "•".repeat(12);
  
  return `${prefix}${maskedPart}${suffix}`;
}

const BYTES_PER_MB = 1024 * 1024;
// Below this a chat reads as "<0.1 MB" rather than a misleading "0.0 MB".
const MB_MIN_SHOWN = 0.1;

// A chat transcript's size, always in MB so rows compare at a glance; "" when unknown.
export function formatMegabytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / BYTES_PER_MB;
  if (mb < MB_MIN_SHOWN) return `<${MB_MIN_SHOWN} MB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

// Below a cent a chat reads as "<$0.01" rather than "$0.00".
const USD_MIN_SHOWN = 0.01;

// A chat's estimated API spend (Claude's own cost-state total), in US dollars; "" when unknown.
export function formatUsd(amount) {
  if (!amount || amount <= 0) return "";
  if (amount < USD_MIN_SHOWN) return `<$${USD_MIN_SHOWN}`;
  return `$${amount.toFixed(2)}`;
}

const pad2 = (n) => String(n).padStart(2, "0");

// The local day of a moment: "04/12/2026" (dd/MM/yyyy); "" when unknown.
export function formatDate(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// Exact local time of a moment: "16:56:37 04/12/2026" (HH:mm:ss dd/MM/yyyy); "" when unknown.
export function formatDateTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// File list date column: "14:05:09" today, "Y-14:05:09" yesterday, "04/12/2026" before.
export function formatModifiedStamp(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const hms = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return hms;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Y-${hms}`;
  return formatDate(ms);
}

// Compact last-activity stamp for a list row: "14:05" today, "05/12 14:05" before.
export function formatShortTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.toDateString() === new Date().toDateString()) return hm;
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${hm}`;
}
