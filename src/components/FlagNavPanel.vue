<script setup>
import { ref, computed } from 'vue'
import { useFlagStore } from '../stores/flags.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useEventsStore } from '../stores/events.js'
import Icon from './Icon.vue'

const emit = defineEmits(['close'])
const flags = useFlagStore()
const ws = useWorkspaceStore()
const events = useEventsStore()
const filter = ref('')

const grouped = computed(() => {
  const q = filter.value.toLowerCase()
  const out = []
  for (const [sid, list] of Object.entries(flags.bySession)) {
    const meta = ws.sessions[sid]
    const filtered = list.filter(
      (f) => !q || (f.note || '').toLowerCase().includes(q) || (f.label || '').toLowerCase().includes(q),
    )
    if (filtered.length) out.push({ sid, slug: meta?.slug || sid.slice(0, 8), flags: filtered })
  }
  return out
})

function preview(f) {
  const evs = events.getEvents(f.sessionId)
  const ev = evs.find((e) => e.id === f.eventId)
  return ev ? (ev.text || '').slice(0, 80).replace(/\n/g, ' ') : f.eventId
}

function jump(f) {
  ws.requestScroll(f.sessionId, f.eventId)
  emit('close')
}
</script>

<template>
  <div class="absolute inset-0 z-40 flex justify-end bg-black/40" @click.self="emit('close')">
    <div class="flex h-full w-full flex-col border-l border-border bg-surface shadow-2xl sm:w-96">
      <div class="flex items-center justify-between border-b border-border px-3 py-2">
        <span class="flex items-center gap-2 text-sm font-medium text-fg">
          <Icon name="flag" :size="13" /> Flags ({{ flags.flags.length }})
        </span>
        <button class="rounded px-2 text-fg hover:bg-surface2" @click="emit('close')">
          <Icon name="close" :size="13" />
        </button>
      </div>
      <input
        v-model="filter"
        placeholder="Filter notes/labels…"
        class="m-2 rounded border border-border bg-bg px-2 py-1 text-xs text-fg outline-none"
      />
      <div class="flex-1 overflow-y-auto px-2 pb-2 text-xs">
        <div v-if="!grouped.length" class="p-4 text-center text-muted">No flags yet</div>
        <div v-for="g in grouped" :key="g.sid" class="mb-3">
          <div class="mb-1 px-1 font-medium text-muted">{{ g.slug }}</div>
          <button
            v-for="f in g.flags"
            :key="f.id"
            class="mb-1 flex w-full items-start gap-2 rounded border border-border p-2 text-left hover:border-accentfg"
            @click="jump(f)"
            @contextmenu.prevent="flags.remove(f.eventId)"
          >
            <Icon name="triangle" :size="12" class="mt-0.5 shrink-0" :style="{ color: f.color }" />
            <span class="min-w-0">
              <span v-if="f.note" class="block text-fg">{{ f.note }}</span>
              <span class="block truncate text-muted">{{ preview(f) }}</span>
            </span>
          </button>
          <div class="px-1 text-[10px] text-muted">right-click a flag to delete</div>
        </div>
      </div>
    </div>
  </div>
</template>
