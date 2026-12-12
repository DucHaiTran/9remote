import { useTerminalStore } from "@/shared/stores/terminalStore";
import { DESKTOP_BREAKPOINT } from "@/features/terminal/constants/terminalConfig";

// Shows a workspace's files: desktop raises the right panel's Files tab, mobile pushes the
// files screen at the workspace root. Main host only — the files screen reads the main bus.
export function openWorkspaceFiles({ workspaceId, workspacePath }) {
  const term = useTerminalStore.getState();
  if ((term.activeWorkspaceId ?? null) !== workspaceId) term.setActiveWorkspaceId(workspaceId);
  if (window.innerWidth >= DESKTOP_BREAKPOINT) term.setRightPanelTab("files", workspacePath);
  else term.pushView({ type: "files", workspace: workspacePath, currentPath: workspacePath });
}
