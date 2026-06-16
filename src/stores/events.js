import { defineStore } from 'pinia'
import { ref } from 'vue'

// Holds normalized event arrays per session. Event arrays are markRaw'd by the
// caller (workspace store) so Vue does not deep-proxy tens of thousands of objects.
export const useEventsStore = defineStore('events', () => {
  const eventsBySession = ref({}) // sessionId -> Event[] (raw)

  function setEvents(sessionId, events) {
    eventsBySession.value[sessionId] = events
  }

  function getEvents(sessionId) {
    return eventsBySession.value[sessionId] || []
  }

  function clear() {
    eventsBySession.value = {}
  }

  return { eventsBySession, setEvents, getEvents, clear }
})
