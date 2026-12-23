// Every workspace screen that is not needed to show the session list or a chat, each in its own file.

import { lazyPanel } from "@/shared/components/ui/lazyPanel";

export const TerminalPane = lazyPanel(() => import("@/features/terminal/components/TerminalPane"));
export const TerminalEditorPanel = lazyPanel(() => import("@/features/terminal/components/TerminalEditorPanel"));
export const FileEditor = lazyPanel(() => import("@/features/fileExplorer/components/FileEditor"));
export const GitPanel = lazyPanel(() => import("@/features/fileExplorer/components/GitPanel"));
export const FileWorkspaceDesktop = lazyPanel(() => import("@/features/fileExplorer/components/FileWorkspaceDesktop"));
export const SideBySideDiff = lazyPanel(() => import("@/features/fileExplorer/components/SideBySideDiff"));
export const RemoteDesktop = lazyPanel(() => import("@/features/remote/components/RemoteDesktop"));
export const MobileMirror = lazyPanel(() => import("@/features/mobile/components/MobileMirror"));
export const BrowserPane = lazyPanel(() => import("@/features/browser/components/BrowserPane"));
export const AgentDashboardView = lazyPanel(() => import("@/features/session/components/AgentDashboardView"));

const SHARED_PANELS = [TerminalPane, TerminalEditorPanel, RemoteDesktop, BrowserPane, MobileMirror, AgentDashboardView];

/** Background fetch order, most used first; each layout only fetches the screens it can open. */
export const PRELOAD_ORDER = {
  mobile: [...SHARED_PANELS, FileEditor, GitPanel],
  desktop: [...SHARED_PANELS, FileWorkspaceDesktop, SideBySideDiff]
};
