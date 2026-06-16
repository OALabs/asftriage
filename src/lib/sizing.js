// Rows rendered beyond the visible window on each side, to cover compositor-thread
// scrolling before the main thread re-renders.
export const VIRTUAL_OVERSCAN = 32

// Cheap height estimate (px) for a render item. Used as the virtualizer's
// estimateSize AND for the minimap band layout so the two stay roughly aligned.
//
// This runs O(n) inside the virtualizer's measurement pass and the minimap layout,
// so it MUST be trivial: it reads only the (non-reactive, markRaw'd) event text
// lengths — no string concatenation, no regex, and no reactive store reads
// (collapse state). An estimate is only the initial guess before a row is
// rendered; dynamic measurement corrects the real height, so exactness here does
// not matter and is not worth the per-item cost on huge sessions.
export function estimateItemSize(item) {
  // Defensive: the virtualizer can briefly call this with an index past the end of
  // the (non-reactive) snapshot during a list-size change; never dereference undefined.
  if (!item) return 0
  if (item.kind === 'gap') return 44
  // Full page-break header separating sessions in the supertimeline.
  if (item.kind === 'session-header') return 150
  const e = item.event
  const len = (e.text ? e.text.length : 0) + (e.toolResultText ? e.toolResultText.length : 0)
  const lines = Math.min(40, 1 + ((len / 80) | 0))
  return 42 + Math.min(700, 18 + lines * 18)
}
