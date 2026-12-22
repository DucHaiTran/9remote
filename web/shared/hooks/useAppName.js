"use client";

import { useSyncExternalStore } from "react";
import { APP_NAME, SHELL_APP_NAME, LAN_APP_NAME, LAN_SHELL_APP_NAME } from "@/shared/constants/appName";
import { isStaticWebPort } from "@/shared/utils/localOrigin";
import { inNativeShell } from "@/shared/lib/nativeShell";

const noSubscribe = () => () => {};

function currentName() {
  if (isStaticWebPort()) return inNativeShell() ? LAN_SHELL_APP_NAME : LAN_APP_NAME;
  return inNativeShell() ? SHELL_APP_NAME : APP_NAME;
}

// Which install is showing the page: the Android shell injects its bridge, everything else is the
// web build. The server render has no window, so it says web and the client corrects it.
export function useAppName() {
  return useSyncExternalStore(noSubscribe, currentName, () => APP_NAME);
}
