// Counts the editors holding unsaved text, so an automatic reload never discards it.
let holders = 0;

/** Register one dirty editor; call the returned function once it is clean or gone. */
export function holdUnsavedEdits() {
  holders += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
  };
}

export const hasUnsavedEdits = () => holders > 0;
