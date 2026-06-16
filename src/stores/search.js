import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useEventsStore } from './events.js'
import { useWorkspaceStore } from './workspace.js'

// Cross-session, context-aware search.
export const useSearchStore = defineStore('search', () => {
  const eventsStore = useEventsStore()
  const workspace = useWorkspaceStore()

  const query = ref('')
  const typeScope = ref('all') // 'all' | event type
  const sessionScope = ref('current') // 'current' | 'open' | 'all'
  const caseSensitive = ref(false)
  const results = ref([]) // [{ sessionId, eventId, type, preview }]
  const cursor = ref(-1)

  const matchCount = computed(() => results.value.length)

  function sessionsInScope() {
    if (sessionScope.value === 'all') return Object.keys(eventsStore.eventsBySession)
    if (sessionScope.value === 'open') return workspace.openTabs
    // 'current': the supertimeline has no single active session — it shows them
    // all — so scope to every loaded session there.
    if (workspace.mode === 'super') return Object.keys(eventsStore.eventsBySession)
    return workspace.activeTab ? [workspace.activeTab] : []
  }

  function run() {
    const q = query.value
    if (!q) {
      results.value = []
      cursor.value = -1
      return
    }
    const needle = caseSensitive.value ? q : q.toLowerCase()
    const out = []
    for (const sid of sessionsInScope()) {
      const events = eventsStore.getEvents(sid)
      for (const e of events) {
        if (typeScope.value !== 'all' && e.type !== typeScope.value) continue
        const hay = caseSensitive.value ? e.text || '' : (e.text || '').toLowerCase()
        const idx = hay.indexOf(needle)
        if (idx !== -1) {
          out.push({
            sessionId: sid,
            eventId: e.id,
            type: e.type,
            preview: preview(e.text || '', idx, q.length),
          })
        }
      }
    }
    results.value = out
    cursor.value = out.length ? 0 : -1
  }

  function preview(text, idx, len) {
    const start = Math.max(0, idx - 30)
    const end = Math.min(text.length, idx + len + 30)
    return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\n/g, ' ') + (end < text.length ? '…' : '')
  }

  function next() {
    if (!results.value.length) return null
    cursor.value = (cursor.value + 1) % results.value.length
    return results.value[cursor.value]
  }

  function prev() {
    if (!results.value.length) return null
    cursor.value = (cursor.value - 1 + results.value.length) % results.value.length
    return results.value[cursor.value]
  }

  function current() {
    return cursor.value >= 0 ? results.value[cursor.value] : null
  }

  const resultsBySession = computed(() => {
    const m = {}
    for (const r of results.value) {
      if (!m[r.sessionId]) m[r.sessionId] = []
      m[r.sessionId].push(r)
    }
    return m
  })

  return {
    query,
    typeScope,
    sessionScope,
    caseSensitive,
    results,
    resultsBySession,
    cursor,
    matchCount,
    run,
    next,
    prev,
    current,
  }
})
