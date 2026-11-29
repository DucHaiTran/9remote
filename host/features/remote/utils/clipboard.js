// Shape OS clipboard text for the remote-desktop clipboard badge.
// Reading is shared with 2-way sync via lib/clipboardWatcher.js.

// Truncate and drop control chars (keep \t \n \r) — avoids garbage from binary clipboard grabs.
// Returns null for empty text so the caller treats it as "nothing to offer".
export function normalizeClipboardText(text, maxLen) {
  if (text == null) return null;
  const clean = (text.length > maxLen ? text.slice(0, maxLen) : text).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  return clean.length > 0 ? clean : null;
}
