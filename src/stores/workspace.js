import { defineStore } from 'pinia'
import { ref, computed, markRaw } from 'vue'
import { useEventsStore } from './events.js'
import { useUiStore } from './ui.js'
import { useFlagStore } from './flags.js'
import { useTranslationStore } from './translation.js'

// Owns ingest, the session registry, and the tab layout.
export const useWorkspaceStore = defineStore('workspace', () => {
  const eventsStore = useEventsStore()

  const sessions = ref({}) // sessionId -> meta
  const openTabs = ref([]) // [sessionId, ...]
  const activeTab = ref(null)

  const ingesting = ref(false)
  const progress = ref({ fileName: '', loaded: 0, total: 0 })
  const parseErrors = ref(0)
  const mode = ref('picker') // 'picker' | 'workspace' | 'super'
  // Whether the combined "supertimeline" view (all sessions stitched into one
  // scrollable page) has been opened; it appears as a pinned tab while true.
  const superOpen = ref(false)
  // A scroll/navigation request consumed by the relevant SessionView/Timeline.
  const scrollRequest = ref(null) // { sessionId, eventId, nonce }
  let scrollNonce = 0

  function requestScroll(sessionId, eventId, { align = 'center' } = {}) {
    // The supertimeline already shows every session on one page, so a scroll
    // request there should jump within it rather than break out into a single-
    // session tab view.
    if (mode.value !== 'super') openSession(sessionId)
    scrollRequest.value = { sessionId, eventId, align, nonce: ++scrollNonce }
  }

  const sessionList = computed(() => Object.values(sessions.value))
  const hasSessions = computed(() => sessionList.value.length > 0)
  // The supertimeline only makes sense when there's more than one session to stitch together.
  const hasMultipleSessions = computed(() => sessionList.value.length > 1)

  let worker = null

  function ingestFiles(files) {
    if (!files || !files.length) return
    ingesting.value = true
    parseErrors.value = 0
    progress.value = { fileName: '', loaded: 0, total: 0 }

    worker = new Worker(new URL('../workers/parser.worker.js', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (e) => handleWorkerMessage(e.data)
    worker.onerror = (err) => {
      console.error('parser worker error', err)
      ingesting.value = false
    }
    worker.postMessage({ type: 'parse', files: Array.from(files) })
  }

  function handleWorkerMessage(msg) {
    switch (msg.type) {
      case 'progress':
        progress.value = { fileName: msg.fileName, loaded: msg.loaded, total: msg.total }
        break
      case 'session':
        registerSession(msg.meta, msg.events)
        break
      case 'done':
        parseErrors.value = msg.parseErrors
        ingesting.value = false
        if (worker) {
          worker.terminate()
          worker = null
        }
        break
      case 'error':
        console.error('parse error:', msg.message)
        ingesting.value = false
        break
    }
  }

  function registerSession(meta, events) {
    sessions.value[meta.sessionId] = meta
    eventsStore.setEvents(meta.sessionId, markRaw(events))
  }

  function openSession(sessionId) {
    if (!sessions.value[sessionId]) return
    if (!openTabs.value.includes(sessionId)) openTabs.value.push(sessionId)
    activeTab.value = sessionId
    mode.value = 'workspace'
  }

  function goToPicker() {
    mode.value = 'picker'
  }

  function openSuperTimeline() {
    superOpen.value = true
    mode.value = 'super'
  }

  function closeSuperTimeline() {
    superOpen.value = false
    if (mode.value === 'super') {
      mode.value = openTabs.value.length ? 'workspace' : 'picker'
    }
  }

  function closeTab(sessionId) {
    openTabs.value = openTabs.value.filter((s) => s !== sessionId)
    if (activeTab.value === sessionId) {
      activeTab.value = openTabs.value[openTabs.value.length - 1] || null
    }
  }

  function reset() {
    sessions.value = {}
    openTabs.value = []
    activeTab.value = null
    superOpen.value = false
    // Return to the initial ingest state so a fresh upload lands on the picker
    // rather than a stale workspace/super view with no active tab.
    mode.value = 'picker'
    progress.value = { fileName: '', loaded: 0, total: 0 }
    parseErrors.value = 0
    eventsStore.clear()
    // Flags and per-box translations are keyed by event id, so they are
    // meaningless once the events are gone — clear them with the session.
    useFlagStore().clear()
    useTranslationStore().clear()
  }

  // Restore a whole workspace from a loaded case file. This is the single entry
  // point for case restoration: it rehydrates sessions/tabs/view AND the ui,
  // flags and translation stores, so every caller restores the same way.
  function loadCase(data) {
    reset()
    for (const s of data.sessions || []) {
      sessions.value[s.meta.sessionId] = s.meta
      eventsStore.setEvents(s.meta.sessionId, markRaw(s.events))
    }
    openTabs.value = data.openTabs || []
    activeTab.value = openTabs.value[0] || null
    superOpen.value = !!data.superOpen
    // Restore the view that was active when the case was saved, falling back to
    // a sensible default if that view is no longer available.
    if (data.view === 'super' && superOpen.value) {
      mode.value = 'super'
    } else if (data.view === 'picker') {
      mode.value = 'picker'
    } else {
      mode.value = openTabs.value.length ? 'workspace' : 'picker'
    }
    useUiStore().restore(data.ui)
    useFlagStore().restore(data.flags)
    useTranslationStore().restore(data.translation)
  }

  return {
    sessions,
    sessionList,
    hasSessions,
    hasMultipleSessions,
    openTabs,
    activeTab,
    ingesting,
    progress,
    parseErrors,
    mode,
    superOpen,
    scrollRequest,
    requestScroll,
    ingestFiles,
    openSession,
    goToPicker,
    openSuperTimeline,
    closeSuperTimeline,
    closeTab,
    reset,
    loadCase,
  }
})
