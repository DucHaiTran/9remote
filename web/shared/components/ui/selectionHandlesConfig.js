// Samsung Internet WebAPKs (standalone) select one word on long-press but draw no
// drag handles, so the selection can't grow — we draw our own there.
export const SELECTION_HANDLES_UA = /SamsungBrowser/;
export const SELECTION_HANDLE_SIZE = 22;
export const SELECTION_TOOLBAR_GAP = 10;
export const SELECTION_TOOLBAR_HEIGHT = 36;
export const SELECTION_COPIED_MS = 900;
export const SELECTION_SKIP_SELECTOR = "input, textarea, [contenteditable=''], [contenteditable='true'], .xterm";
