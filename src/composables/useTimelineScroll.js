import { nextTick, onBeforeUnmount } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useEventsStore } from '../stores/events.js'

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
// Frames the indexById poll waits for after a thread-expand toggle. Big
// transcripts (tens of thousands of events) can take longer than a couple of
// frames for filtered/items/indexById/rawItems to settle, especially on
// underpowered hardware. 60 frames is ~1s — generous enough to ride out a
// layout thrash without the analyst noticing, and short enough that an actual
// missing target gives up promptly.
const INDEX_SETTLE_FRAMES = 60

export function useTimelineScroll({ rowVirtualizer, scrollEl, items, indexById }) {
  const ui = useUiStore()
  const eventsStore = useEventsStore()
  let raf = 0
  // Generation token: every call to scrollToEvent bumps this. Deferred work
  // (waitForIndex's nextTick(done), keepRowAtTop / bringHitIntoView's RAF chain)
  // captures the token at scheduling time and bails if the current generation
  // has moved on. nextTick microtasks aren't cancellable by cancel(), so this
  // token is the only thing preventing competing scroll loops on rapid prev/
  // next flag navigation.
  let generation = 0

  function cancel() {
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
    // Bumping invalidates any in-flight deferred callbacks.
    generation++
  }

  function keepRowAtTop(idx, token, tries = 0) {
    if (token !== generation) return
    if (!scrollEl.value) return
    rowVirtualizer.value.scrollToIndex(idx, { align: 'start' })
    if (tries < 12) raf = requestAnimationFrame(() => keepRowAtTop(idx, token, tries + 1))
  }

  function bringHitIntoView(idx, token, tries = 0) {
    raf = requestAnimationFrame(() => {
      if (token !== generation) return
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
      if (tries < 16) bringHitIntoView(idx, token, tries + 1)
    })
  }

  function scrollToEvent(eventId, align = 'center') {
    cancel()
    const token = generation
    // Search and flag-nav can target sub-agent child events (parentEventId set);
    // children are filtered OUT of the render list when their parent thread is
    // collapsed, so a direct indexById lookup misses them. Resolve via the
    // events store's id index (O(1), no per-session scan, no fragile id
    // string-splitting that breaks for session ids containing `:` or `#`) and
    // expand the parent thread before scrolling.
    const found = eventsStore.findEvent(eventId)
    const ev = found ? found.event : null
    if (ev && ev.parentEventId && !ui.isThreadExpanded(ev.parentEventId)) {
      ui.toggleThread(ev.parentEventId)
    }
    // Wait for the render list to settle. Toggling thread expansion dirties
    // several computeds (filtered -> items -> indexById) AND a separate watch
    // that snapshots rawItems for the virtualizer hot path; a single nextTick
    // can miss the watch's flush slot, so the first scrollToIndex would run
    // against a stale offset cache.
    waitForIndex(eventId, INDEX_SETTLE_FRAMES, token, (settled) => {
      if (token !== generation) return
      const idx = indexById.value[eventId]
      if (idx == null) {
        if (!settled) {
          // Budget exhausted: helps diagnose silent "flag-nav did nothing"
          // bugs on huge sessions where the host computeds haven't caught up.
          console.warn(
            `[asftriage] scrollToEvent: ${eventId} did not appear in indexById within ${INDEX_SETTLE_FRAMES} frames`,
          )
        }
        return
      }
      // Ensure the target box is expanded so it is findable/measurable.
      const item = items.value[idx]
      if (item?.kind === 'event' && ui.isCollapsed(item.event)) ui.toggleBox(item.event)
      nextTick(() => {
        if (token !== generation) return
        if (align === 'start') {
          keepRowAtTop(idx, token)
        } else {
          rowVirtualizer.value.scrollToIndex(idx, { align: 'center' })
          bringHitIntoView(idx, token)
        }
      })
    })
  }

  // Poll for indexById population across a frame budget — used to ride out the
  // gap between a reactive mutation (thread toggle) and the host component's
  // items watcher firing. `done(settled)` runs with `settled=true` if the id
  // appeared in time, `false` if the budget was exhausted (caller logs).
  function waitForIndex(eventId, framesLeft, token, done) {
    if (token !== generation) return
    if (indexById.value[eventId] != null) {
      nextTick(() => done(true))
      return
    }
    if (framesLeft <= 0) {
      nextTick(() => done(false))
      return
    }
    raf = requestAnimationFrame(() => waitForIndex(eventId, framesLeft - 1, token, done))
  }

  onBeforeUnmount(cancel)
  return { scrollToEvent }
}
