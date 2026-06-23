import { defineStore } from 'pinia'
import { ref, reactive } from 'vue'
import { translateToEnglish } from '../lib/translate.js'

// Per-box translation cache + active toggles. Translation is the one feature
// that sends evidence text off-machine (to Google), so it is opt-in and warned.
export const useTranslationStore = defineStore('translation', () => {
  const cache = reactive({}) // eventId -> translated text
  const active = reactive({}) // eventId -> boolean
  const pending = reactive({}) // eventId -> boolean
  const warned = ref(false) // user acknowledged the off-machine warning

  function isActive(eventId) {
    return !!active[eventId]
  }
  function isPending(eventId) {
    return !!pending[eventId]
  }
  function getTranslation(eventId) {
    return cache[eventId]
  }

  async function toggle(eventId, sourceText) {
    if (active[eventId]) {
      active[eventId] = false
      return
    }
    active[eventId] = true
    if (cache[eventId] != null) return // cached
    pending[eventId] = true
    try {
      cache[eventId] = await translateToEnglish(sourceText)
    } catch (err) {
      cache[eventId] = `[translation failed: ${err.message}]`
    } finally {
      pending[eventId] = false
    }
  }

  function acknowledgeWarning() {
    warned.value = true
  }

  function clear() {
    for (const k of Object.keys(cache)) delete cache[k]
    for (const k of Object.keys(active)) delete active[k]
    for (const k of Object.keys(pending)) delete pending[k]
  }

  // Move per-event translation state when an event id changes under a merge
  // de-orphan (orphan synthetic -> real parent). `map` is oldId -> newId.
  function remapEventIds(map) {
    for (const obj of [cache, active, pending]) {
      for (const [oldId, newId] of map) {
        if (oldId in obj) {
          obj[newId] = obj[oldId]
          delete obj[oldId]
        }
      }
    }
  }

  function snapshot() {
    // Persist both the translated text and which boxes were shown translated, so
    // a reloaded case renders exactly as it did at save time (the text is cached,
    // so showing it again issues no new off-machine request).
    return { cache: { ...cache }, active: { ...active } }
  }

  function restore(s) {
    clear()
    if (!s) return
    Object.assign(cache, s.cache || {})
    Object.assign(active, s.active || {})
  }

  return {
    cache,
    active,
    pending,
    warned,
    isActive,
    isPending,
    getTranslation,
    toggle,
    acknowledgeWarning,
    clear,
    remapEventIds,
    snapshot,
    restore,
  }
})
