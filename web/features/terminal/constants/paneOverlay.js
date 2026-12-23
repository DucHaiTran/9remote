// Floating quick-action circles at the pane's top-right. Material mirrors the
// 9love chat chips (glass + specular rim), so the controls read as one family
// across panes. Exported so the AI pane's cluster is the same cluster, not a lookalike.
export const OVERLAY_BTN_CLS =
  "p-1.5 bg-surface-2/60 hover:bg-surface-3 text-text rounded-full transition-all duration-150 ease-out active:scale-[0.94] backdrop-blur-md ring-1 ring-[var(--lg-edge)] shadow-[inset_0_1px_0_var(--lg-rim),var(--lg-lift-chip)]";
export const OVERLAY_ICON_SM = "sm:w-3.5 sm:h-3.5";
