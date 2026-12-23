// Maintains scroll position via anchor node when older messages are prepended.
// Threshold in pixels to treat viewport as pinned to bottom.
export const AT_BOTTOM_PX = 8;

// Elements remembered per snapshot: one may be redrawn by the prepend, so the next one stands in.
const ANCHOR_CANDIDATES = 8;

/** The first turns and rows at or below the viewport's top, with where each sits in the content. */
export function anchorNodes(el) {
  const viewTop = el.getBoundingClientRect().top;
  const out = [];
  for (const node of el.querySelectorAll("[data-turn-rows] > *, [data-turn-key]")) {
    const box = node.getBoundingClientRect();
    if (box.bottom <= viewTop) continue;
    // A turn that starts above the viewport grows in place, so its own top says nothing.
    if (node.hasAttribute("data-turn-key") && box.top < viewTop) continue;
    out.push({ node, nodeTop: box.top - viewTop + el.scrollTop });
    if (out.length === ANCHOR_CANDIDATES) break;
  }
  return out;
}

// Snapshot scroll and anchor node position before prepending content.
export function anchorFrom({ scrollTop = 0, scrollHeight = 0, clientHeight = 0, nodeTop = 0 } = {}) {
  return {
    nodeTop,
    scrollTop,
    atBottom: scrollHeight - scrollTop - clientHeight < AT_BOTTOM_PX
  };
}

// Compute new scrollTop to keep anchor node at same viewport offset after prepending.
export function anchoredScrollTop(anchor, { scrollHeight = 0, clientHeight = 0, nodeTop = 0 } = {}) {
  if (!anchor) return null;
  if (anchor.atBottom) return scrollHeight;
  if (nodeTop <= anchor.nodeTop) return null;
  return Math.max(0, nodeTop - (anchor.nodeTop - anchor.scrollTop));
}
