import { defineStore } from 'pinia'
import { ref } from 'vue'

// Holds normalized event arrays per session. Event arrays are markRaw'd by the
// caller (workspace store) so Vue does not deep-proxy tens of thousands of objects.
export const useEventsStore = defineStore('events', () => {
  const eventsBySession = ref({}) // sessionId -> Event[] (raw)
  // eventId -> { sessionId, event } index for O(1) cross-session lookups (used
  // by useTimelineScroll's flag-nav / search jump path, which must resolve an
  // event id to its session BEFORE expanding the parent thread). Built on every
  // setEvents call; cheap because event arrays are markRaw'd.
  const indexById = new Map()

  function setEvents(sessionId, events) {
    // Drop any stale entries for this session before re-indexing.
    const prev = eventsBySession.value[sessionId]
    if (prev) for (const e of prev) indexById.delete(e.id)
    eventsBySession.value[sessionId] = events
    for (const e of events) {
      // Event ids are `${sessionId}:${rawIndex}#suffix` so cross-session
      // collisions only arise from corrupted case files or sessionId reuse.
      // Silently overwriting would make flag-nav / search jumps land in the
      // wrong session with no diagnostic — surface it so the analyst sees a
      // signal even if we still have to pick one winner.
      const existing = indexById.get(e.id)
      if (existing && existing.sessionId !== sessionId) {
        console.warn(
          `[asftriage] event id collision: ${e.id} appears in both session "${existing.sessionId}" and "${sessionId}". Flag-nav / search jumps for this id will resolve to the most recently loaded session.`,
        )
      }
      indexById.set(e.id, { sessionId, event: e })
    }
  }

  function getEvents(sessionId) {
    return eventsBySession.value[sessionId] || []
  }

  // Resolve an event id to { sessionId, event } regardless of which session it
  // lives in. Returns null when the id is unknown.
  function findEvent(eventId) {
    return indexById.get(eventId) || null
  }

  function clear() {
    eventsBySession.value = {}
    indexById.clear()
  }

  return { eventsBySession, setEvents, getEvents, findEvent, clear }
})
