import { defineStore } from 'pinia'
import { ref, reactive, computed } from 'vue'
import { EVENT_TYPES, DEFAULT_GAP_THRESHOLD_MIN } from '../lib/constants.js'
import { defaultFilters, literalFilter } from '../lib/redactors.js'

// Global + per-session view state.
export const useUiStore = defineStore('ui', () => {
  // Global toggles
  const redactionOn = ref(false)

  // Configurable redaction filter set. Seeded from the built-in defaults; the
  // analyst can enable/disable, add and remove filters via the settings dialog.
  const redactionFilters = ref(defaultFilters())
  const activeRedactionFilters = computed(() => redactionFilters.value.filter((f) => f.enabled !== false))

  function setFilterEnabled(id, value) {
    const f = redactionFilters.value.find((x) => x.id === id)
    if (f) f.enabled = value
  }

  function addRedactionFilter(filter) {
    const id = crypto.randomUUID()
    redactionFilters.value.push({ enabled: true, builtin: false, ...filter, id })
    return id
  }

  function removeRedactionFilter(id) {
    redactionFilters.value = redactionFilters.value.filter((f) => f.id !== id)
  }

  function resetRedactionFilters() {
    redactionFilters.value = defaultFilters()
  }

  // Redact an exact text selection: add it as a literal filter and turn redaction
  // on so the effect is immediately visible.
  function redactSelection(text) {
    if (!text) return
    const id = crypto.randomUUID()
    redactionFilters.value.push(literalFilter(text, id))
    redactionOn.value = true
    return id
  }
  const timezone = ref('UTC')
  // System events are shown by default; collapsing hides them (mirrors typeCollapsed).
  const systemCollapsed = ref(false)
  const gapThresholdMin = ref(DEFAULT_GAP_THRESHOLD_MIN)
  const theme = ref('dark') // 'dark' | 'light'

  // Collapse-all per type (global default applied to every box of that type).
  const typeCollapsed = reactive({
    [EVENT_TYPES.PROMPT]: false,
    [EVENT_TYPES.RESPONSE]: false,
    [EVENT_TYPES.THINKING]: false,
    [EVENT_TYPES.TOOL]: false,
    [EVENT_TYPES.AGENT]: false,
  })

  // Per-box explicit overrides: eventId -> boolean (collapsed). Takes precedence
  // over the type-level default.
  const boxOverrides = reactive({})

  // Sub-agent thread expansion state: parentEventId -> true means expanded.
  // Default (unset) is collapsed, so the timeline doesn't dump ~100 sub-agent
  // events on the analyst before they ask. Persists in the case file so
  // expansion choices survive a save/reload.
  const threadExpanded = reactive({})
  function toggleThread(eventId) {
    threadExpanded[eventId] = !threadExpanded[eventId]
  }
  function isThreadExpanded(eventId) {
    return !!threadExpanded[eventId]
  }

  function isCollapsed(event) {
    if (event.id in boxOverrides) return boxOverrides[event.id]
    return !!typeCollapsed[event.type]
  }

  function toggleBox(event) {
    const current = isCollapsed(event)
    boxOverrides[event.id] = !current
  }

  function collapseAllType(type, value) {
    typeCollapsed[type] = value
    // A collapse-all action resets individual box overrides so the global
    // setting visibly takes effect everywhere.
    for (const id of Object.keys(boxOverrides)) delete boxOverrides[id]
  }

  // Carry per-box collapse overrides and thread-expansion state across an event-id
  // change (merge de-orphan: an orphan synthetic's id becomes a real parent's id).
  // boxOverrides is keyed by event id, threadExpanded by parent (the orphan WAS a
  // parent), so both must follow. `map` is oldId -> newId.
  function remapEventIds(map) {
    for (const [oldId, newId] of map) {
      if (oldId in boxOverrides) {
        boxOverrides[newId] = boxOverrides[oldId]
        delete boxOverrides[oldId]
      }
      if (oldId in threadExpanded) {
        threadExpanded[newId] = threadExpanded[oldId]
        delete threadExpanded[oldId]
      }
    }
  }

  function snapshot() {
    return {
      redactionOn: redactionOn.value,
      redactionFilters: redactionFilters.value.map((f) => ({ ...f })),
      timezone: timezone.value,
      systemCollapsed: systemCollapsed.value,
      gapThresholdMin: gapThresholdMin.value,
      theme: theme.value,
      typeCollapsed: { ...typeCollapsed },
      boxOverrides: { ...boxOverrides },
      threadExpanded: { ...threadExpanded },
    }
  }

  function restore(s) {
    if (!s) return
    redactionOn.value = !!s.redactionOn
    // A saved filter set is restored verbatim — including an intentionally empty
    // one. Only fall back to the built-ins when the field is genuinely absent.
    redactionFilters.value = Array.isArray(s.redactionFilters)
      ? s.redactionFilters.map((f) => ({ ...f }))
      : defaultFilters()
    timezone.value = s.timezone || 'UTC'
    systemCollapsed.value = !!s.systemCollapsed
    // 0 is a valid threshold (disables gap dividers), so guard on type, not falsiness.
    gapThresholdMin.value =
      typeof s.gapThresholdMin === 'number' ? s.gapThresholdMin : DEFAULT_GAP_THRESHOLD_MIN
    theme.value = s.theme || 'dark'
    Object.assign(typeCollapsed, s.typeCollapsed || {})
    Object.keys(boxOverrides).forEach((k) => delete boxOverrides[k])
    Object.assign(boxOverrides, s.boxOverrides || {})
    Object.keys(threadExpanded).forEach((k) => delete threadExpanded[k])
    Object.assign(threadExpanded, s.threadExpanded || {})
  }

  return {
    redactionOn,
    redactionFilters,
    activeRedactionFilters,
    setFilterEnabled,
    addRedactionFilter,
    removeRedactionFilter,
    resetRedactionFilters,
    redactSelection,
    timezone,
    systemCollapsed,
    gapThresholdMin,
    theme,
    typeCollapsed,
    boxOverrides,
    threadExpanded,
    toggleThread,
    isThreadExpanded,
    isCollapsed,
    toggleBox,
    collapseAllType,
    remapEventIds,
    snapshot,
    restore,
  }
})
