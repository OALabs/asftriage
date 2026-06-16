import { nextTick, onBeforeUnmount } from 'vue'
import { useUiStore } from '../stores/ui.js'

// Shared scroll-to-event behavior for the virtualized timelines (single-session
// Timeline and the combined SuperTimeline). Centering a virtualized row is not a
// one-shot operation: the row renders a frame after scrollToIndex, and dynamic
// measurement of a tall box settles a frame or two later still — each shift moves
// offsets, so we re-assert across several frames and let the last one win.
//
// Crucially this owns a SINGLE animation-frame handle: a new scroll request (or
// unmount) cancels any in-flight chain, so rapid next/prev navigation can't spawn
// overlapping loops that fight over scrollTop.
//
// Params are refs/getters from the host component:
//   rowVirtualizer — the @tanstack/vue-virtual virtualizer ref
//   scrollEl       — ref to the scroll container element
//   items          — ref/computed of the render list
//   indexById      — ref/computed mapping item id -> index
export function useTimelineScroll({ rowVirtualizer, scrollEl, items, indexById }) {
  const ui = useUiStore()
  let raf = 0

  function cancel() {
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  function keepRowAtTop(idx, tries = 0) {
    if (!scrollEl.value) return
    rowVirtualizer.value.scrollToIndex(idx, { align: 'start' })
    if (tries < 12) raf = requestAnimationFrame(() => keepRowAtTop(idx, tries + 1))
  }

  function bringHitIntoView(idx, tries = 0) {
    raf = requestAnimationFrame(() => {
      const root = scrollEl.value
      if (!root) return
      const hit = root.querySelector('.cf-hit-active')
      if (hit) {
        // Center the hit from layout rects rather than Element.scrollIntoView,
        // which miscomputes against the virtualizer's per-row CSS transform.
        const m = hit.getBoundingClientRect()
        const c = root.getBoundingClientRect()
        const desiredTop = c.top + root.clientHeight / 2 - m.height / 2
        root.scrollTop += m.top - desiredTop
      } else {
        rowVirtualizer.value.scrollToIndex(idx, { align: 'center' })
      }
      if (tries < 16) bringHitIntoView(idx, tries + 1)
    })
  }

  function scrollToEvent(eventId, align = 'center') {
    cancel()
    const idx = indexById.value[eventId]
    if (idx == null) return
    // Ensure the target box is expanded so it is findable/measurable.
    const item = items.value[idx]
    if (item?.kind === 'event' && ui.isCollapsed(item.event)) ui.toggleBox(item.event)
    nextTick(() => {
      if (align === 'start') {
        keepRowAtTop(idx)
      } else {
        rowVirtualizer.value.scrollToIndex(idx, { align: 'center' })
        bringHitIntoView(idx)
      }
    })
  }

  onBeforeUnmount(cancel)
  return { scrollToEvent }
}
