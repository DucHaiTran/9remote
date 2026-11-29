// In-process Win32 clipboard text read via koffi — no PowerShell spawn per poll.
import { createLogger } from "./logger.js";

const logger = createLogger("clipboard");
const CF_UNICODETEXT = 13;

let api; // undefined = not loaded yet, null = unavailable (caller falls back to PowerShell)

async function loadApi() {
  if (api !== undefined) return api;
  try {
    const koffi = (await import("koffi")).default;
    const user32 = koffi.load("user32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    api = {
      decode: (ptr) => koffi.decode(ptr, "char16_t", -1),
      sequence: user32.func("uint32 __stdcall GetClipboardSequenceNumber()"),
      hasText: user32.func("bool __stdcall IsClipboardFormatAvailable(uint32 fmt)"),
      open: user32.func("bool __stdcall OpenClipboard(void *hwnd)"),
      close: user32.func("bool __stdcall CloseClipboard()"),
      getData: user32.func("void * __stdcall GetClipboardData(uint32 fmt)"),
      lock: kernel32.func("void * __stdcall GlobalLock(void *h)"),
      unlock: kernel32.func("bool __stdcall GlobalUnlock(void *h)"),
    };
  } catch (e) {
    logger.warn(`Win32 clipboard API unavailable, using PowerShell: ${e.message}`);
    api = null;
  }
  return api;
}

export async function hasWinClipboardApi() {
  return (await loadApi()) !== null;
}

// 0 means "no access to the window station" — callers must then read every time.
export async function getWinClipboardSequence() {
  const a = await loadApi();
  return a ? a.sequence() : 0;
}

// "" when the clipboard holds no text (image, files, empty). Throws while another app holds it open.
export async function readWinClipboardText() {
  const a = await loadApi();
  if (!a) throw new Error("Win32 clipboard API unavailable");
  if (!a.hasText(CF_UNICODETEXT)) return "";
  if (!a.open(null)) throw new Error("clipboard is busy");
  try {
    const handle = a.getData(CF_UNICODETEXT);
    if (!handle) return "";
    const ptr = a.lock(handle);
    if (!ptr) return "";
    try {
      return a.decode(ptr);
    } finally {
      a.unlock(handle);
    }
  } finally {
    a.close();
  }
}
