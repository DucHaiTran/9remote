"use client";

import { useCallback } from "react";
import { Diff2HtmlUI } from "diff2html/lib/ui/js/diff2html-ui-slim.js";
import "diff2html/bundles/css/diff2html.min.css";

// Kept apart from DiffBody: diff2html and its highlighter are only needed on wide screens.
export default function SideBySideDiff({ diff, className = "" }) {
  const containerRef = useCallback((node) => {
    if (!node || !diff) return;
    try {
      new Diff2HtmlUI(node, diff, {
        drawFileList: false,
        matching: "words",
        outputFormat: "side-by-side",
        renderNothingWhenEmpty: false
      }).draw();
    } catch {
      // textContent, not innerHTML — the diff carries file contents verbatim.
      node.replaceChildren(Object.assign(document.createElement("pre"), {
        className: "text-text-muted p-4",
        textContent: diff
      }));
    }
  }, [diff]);

  return (
    <div
      ref={containerRef}
      className={`diff-themed select-text bg-surface rounded overflow-hidden text-sm ${className}`}
    />
  );
}
