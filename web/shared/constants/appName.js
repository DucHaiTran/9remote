// Installed-app names, one per build: W = web/PWA, A = the Android shell APK, L = the LAN port
// (2200) or the dev server. Keeps the four installs on one phone apart. The APK names live in android-shell too.
const LOCAL = process.env.NODE_ENV === "development";
export const LAN_APP_NAME = "9 Remote WL";
export const LAN_SHELL_APP_NAME = "9 Remote AL";
export const APP_NAME = LOCAL ? LAN_APP_NAME : "9 Remote W";
export const SHELL_APP_NAME = LOCAL ? LAN_SHELL_APP_NAME : "9 Remote A";
// Launcher icons carry the build letter too (public/icon-192-wl.png, …).
const ICON_SUFFIX = LOCAL ? "-wl" : "-w";
export function variantIcon(src) {
  return src.replace(/\.png$/, `${ICON_SUFFIX}.png`);
}
const NAME_PREFIX = "9 Remote ";

// The build letter alone ("WL"), for tight spots like a header badge.
export function appVariant(name) {
  return name.startsWith(NAME_PREFIX) ? name.slice(NAME_PREFIX.length) : name;
}
