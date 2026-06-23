import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { FLAG_COLORS } from '../lib/constants.js'

// Cross-session flags (these double as the tagging mechanism).
export const useFlagStore = defineStore('flags', () => {
  const flags = ref([]) // { id, sessionId, eventId, color, label, note }

  // Default colour for a new flag is red; once the user picks a different
  // colour during the session it becomes the new default.
  const lastColor = ref(FLAG_COLORS[0].value)
  function setLastColor(color) {
    if (color) lastColor.value = color
  }

  const byEvent = computed(() => {
    const m = {}
    for (const f of flags.value) m[f.eventId] = f
    return m
  })

  const bySession = computed(() => {
    const m = {}
    for (const f of flags.value) {
      if (!m[f.sessionId]) m[f.sessionId] = []
      m[f.sessionId].push(f)
    }
    return m
  })

  function getFlag(eventId) {
    return byEvent.value[eventId] || null
  }

  function addOrUpdate({ sessionId, eventId, color, label, note }) {
    const existing = flags.value.find((f) => f.eventId === eventId)
    if (existing) {
      existing.color = color ?? existing.color
      existing.label = label ?? existing.label
      existing.note = note ?? existing.note
      return existing
    }
    const flag = { id: crypto.randomUUID(), sessionId, eventId, color, label: label || '', note: note || '' }
    flags.value.push(flag)
    return flag
  }

  function remove(eventId) {
    flags.value = flags.value.filter((f) => f.eventId !== eventId)
  }

  // Re-point flags whose event id changed underneath them. Used when a merge
  // dissolves an orphan synthetic Agent event into a real parent (de-orphan): the
  // flag/note the analyst put on the orphan must follow to the real parent rather
  // than dangle. `map` is oldEventId -> newEventId.
  function remapEventIds(map) {
    for (const f of flags.value) {
      const next = map.get(f.eventId)
      if (next) f.eventId = next
    }
  }

  function clear() {
    flags.value = []
  }

  function snapshot() {
    return flags.value.map((f) => ({ ...f }))
  }

  function restore(list) {
    flags.value = (list || []).map((f) => ({ ...f }))
  }

  return { flags, lastColor, setLastColor, byEvent, bySession, getFlag, addOrUpdate, remove, remapEventIds, clear, snapshot, restore }
})
