<script setup>
import { ref, computed } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useSearchStore } from '../stores/search.js'
import { computeRedactionRanges, redactText } from '../lib/redactors.js'

const props = defineProps({
  text: { type: String, default: '' },
  eventId: { type: String, default: '' },
  maxChars: { type: Number, default: 6000 },
  mono: Boolean,
})

const ui = useUiStore()
const search = useSearchStore()
const expanded = ref(false)

const truncated = computed(() => props.text.length > props.maxChars && !expanded.value)

const shown = computed(() => {
  let t = props.text
  // Strip trailing horizontal whitespace per line. Pasted docs often pad every line
  // with many trailing spaces; they hang past the box and bloat selected/copied
  // text. Leading indentation and blank lines are preserved; the raw text is kept
  // intact in the event store, this only affects how the body is shown/copied.
  t = t.replace(/[^\S\n]+$/gm, '')
  if (ui.redactionOn) t = redactText(t, computeRedactionRanges(t, ui.activeRedactionFilters))
  if (truncated.value) t = t.slice(0, props.maxChars)
  return t
})

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// With no active query the text is shown verbatim via fast/safe text
// interpolation — no escape regex, no v-html parse — which keeps mounting rows
// cheap while scrolling. Only build/parse highlight HTML when actually searching.
const hasQuery = computed(() => !!search.query)

const html = computed(() => {
  const text = shown.value
  const q = search.query
  if (!q) return escapeHtml(text)
  const isActive = search.current()?.eventId === props.eventId
  const cls = isActive ? 'cf-hit cf-hit-active' : 'cf-hit'
  let re
  try {
    re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), search.caseSensitive ? 'g' : 'gi')
  } catch {
    return escapeHtml(text)
  }
  // Match against the RAW text, then HTML-escape each slice separately. Escaping
  // first (as before) would let queries match injected entities (e.g. "amp" in
  // "&amp;") and would miss any query containing <, > or &.
  let out = ''
  let last = 0
  let m
  while ((m = re.exec(text)) !== null) {
    if (m.index === re.lastIndex) {
      re.lastIndex++
      continue
    }
    out += escapeHtml(text.slice(last, m.index))
    out += `<mark class="${cls}">${escapeHtml(m[0])}</mark>`
    last = m.index + m[0].length
  }
  out += escapeHtml(text.slice(last))
  return out
})
</script>

<template>
  <div>
    <pre
      v-if="hasQuery"
      class="overflow-x-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed sm:overflow-hidden"
      :class="mono ? 'font-mono' : 'font-sans'"
      v-html="html"
    />
    <pre
      v-else
      class="overflow-x-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed sm:overflow-hidden"
      :class="mono ? 'font-mono' : 'font-sans'"
      >{{ shown }}</pre
    >
    <button
      v-if="text.length > maxChars"
      class="mt-1 text-[11px] text-accentfg hover:underline"
      @click="expanded = !expanded"
    >
      {{ expanded ? 'Show less' : `Show full (${(text.length / 1000).toFixed(0)}k chars)` }}
    </button>
  </div>
</template>
