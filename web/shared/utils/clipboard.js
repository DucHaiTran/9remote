// Copies text, also on plain-http origins (LAN dev) where navigator.clipboard is missing. Resolves true on success.
export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
    if (ok) return true;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  return ok;
}
