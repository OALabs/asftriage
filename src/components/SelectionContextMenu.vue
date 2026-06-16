<script setup>
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useSearchStore } from '../stores/search.js'
import { useUiStore } from '../stores/ui.js'
import Icon from './Icon.vue'

// Custom right-click menu that appears only when text is selected (Copy / Search /
// Redact). With nothing selected the contextmenu event is left untouched, so the
// browser's native right-click menu is available everywhere else. (Flagging is done
// via the flag button in each box's header, not by right-clicking.)
const search = useSearchStore()
const ui = useUiStore()

const open = ref(false)
const pos = ref({ x: 0, y: 0 })
const selected = ref('')

const preview = computed(() => {
  const t = selected.value.replace(/\s+/g, ' ').trim()
  return t.length > 40 ? t.slice(0, 40) + '…' : t
})

function onContextMenu(e) {
  const sel = window.getSelection()
  const text = sel ? sel.toString() : ''
  if (!text.trim()) {
    // No selection — don't interfere with the flag editor / native menu.
    open.value = false
    return
  }
  e.preventDefault()
  e.stopPropagation()
  selected.value = text
  // Clamp the menu inside the viewport (menu is ~180px wide, ~108px tall).
  const x = Math.min(e.clientX, window.innerWidth - 190)
  const y = Math.min(e.clientY, window.innerHeight - 120)
  pos.value = { x: Math.max(4, x), y: Math.max(4, y) }
  open.value = true
}

function close() {
  open.value = false
}

async function doCopy() {
  try {
    await navigator.clipboard.writeText(selected.value)
  } catch {
    // Clipboard API can be blocked; fall back to a transient textarea + execCommand.
    const ta = document.createElement('textarea')
    ta.value = selected.value
    document.body.appendChild(ta)
    ta.select()
    try { document.execCommand('copy') } catch {}
    document.body.removeChild(ta)
  }
  close()
}

function doSearch() {
  search.query = selected.value
  search.run()
  close()
}

function doRedact() {
  ui.redactSelection(selected.value)
  close()
}

function onKey(e) {
  if (e.key === 'Escape') close()
}

onMounted(() => {
  document.addEventListener('contextmenu', onContextMenu, true)
  // Any plain click, scroll or Escape dismisses the menu.
  window.addEventListener('click', close, true)
  window.addEventListener('scroll', close, true)
  window.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  document.removeEventListener('contextmenu', onContextMenu, true)
  window.removeEventListener('click', close, true)
  window.removeEventListener('scroll', close, true)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div
    v-if="open"
    class="fixed z-50 w-44 overflow-hidden rounded-md border border-border bg-surface py-1 text-xs text-fg shadow-2xl"
    :style="{ left: pos.x + 'px', top: pos.y + 'px' }"
    @contextmenu.prevent.stop
  >
    <div class="truncate border-b border-border px-3 py-1 text-[11px] text-muted" :title="selected">“{{ preview }}”</div>
    <button class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface2" @click="doCopy">
      <Icon name="copy" :size="13" /> Copy
    </button>
    <button class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface2" @click="doSearch">
      <Icon name="search" :size="13" /> Search
    </button>
    <button class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface2" @click="doRedact">
      <Icon name="triangle" :size="13" /> Redact
    </button>
  </div>
</template>
