<script setup>
import { ref, computed } from 'vue'
import { formatTsShort } from '../lib/time.js'
import { useUiStore } from '../stores/ui.js'
import Icon from './Icon.vue'
import ToolHistogramModal from './ToolHistogramModal.vue'

const props = defineProps({ meta: { type: Object, required: true } })
const ui = useUiStore()
const collapsed = ref(false)
const showHistogram = ref(false)

const duration = computed(() => {
  if (!props.meta.startTs || !props.meta.endTs) return '—'
  const ms = props.meta.endTs - props.meta.startTs
  const d = Math.floor(ms / 86400000)
  const h = Math.floor((ms % 86400000) / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  return [d && `${d}d`, h && `${h}h`, `${m}m`].filter(Boolean).join(' ')
})

const toolTotal = computed(() => Object.values(props.meta.toolHistogram || {}).reduce((a, b) => a + b, 0))
</script>

<template>
  <div class="border-b border-border bg-surface text-xs">
    <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:flex-nowrap">
      <button class="flex items-center gap-2 hover:opacity-80" @click="collapsed = !collapsed">
        <Icon name="chevron" :size="15" :class="collapsed ? '' : 'rotate-90'" class="text-muted transition-transform" />
        <span class="font-medium text-fg">{{ meta.slug || meta.sessionId.slice(0, 8) }}</span>
        <span class="hidden font-mono text-[10px] text-muted sm:inline">{{ meta.sessionId }}</span>
      </button>
      <div class="flex items-center gap-2">
        <button
          class="flex items-center gap-1 rounded border border-border px-2 py-0.5 text-fg hover:bg-surface2"
          @click="showHistogram = true"
        >
          <Icon name="histogram" :size="12" /> Tools ({{ toolTotal }})
        </button>
        <span class="text-muted">{{ meta.eventCount.toLocaleString() }} events</span>
      </div>
    </div>

    <div v-if="!collapsed" class="space-y-1 px-3 pb-3 text-fg [overflow-wrap:anywhere] sm:[overflow-wrap:normal]">
      <div><span class="text-muted">Model:</span> {{ (meta.models || []).join(', ') || '—' }}</div>
      <div class="truncate"><span class="text-muted">Project:</span> {{ meta.project || '—' }}</div>
      <div v-if="meta.provider"><span class="text-muted">Provider:</span> {{ meta.provider }}</div>
      <div v-if="meta.originator"><span class="text-muted">Originator:</span> {{ meta.originator }}</div>
      <div v-if="!meta.provider"><span class="text-muted">Branch:</span> {{ meta.gitBranch || '—' }}</div>
      <div><span class="text-muted">Version:</span> {{ meta.version || '—' }}</div>
      <div>
        <span class="text-muted">Records:</span> {{ meta.recordCount.toLocaleString() }} · errors {{ meta.parseErrors || 0 }}
      </div>
      <div>
        <span class="text-muted">Span:</span>
        {{ formatTsShort(meta.startTs, ui.timezone) }} → {{ formatTsShort(meta.endTs, ui.timezone) }}
        <span class="text-muted">({{ duration }})</span>
      </div>
      <div class="flex flex-wrap gap-2 pt-1 text-[11px]">
        <span v-for="(c, t) in meta.perType" :key="t" class="rounded bg-surface2 px-1.5 py-0.5">{{ t }}: {{ c }}</span>
      </div>
    </div>

    <ToolHistogramModal v-if="showHistogram" :meta="meta" @close="showHistogram = false" />
  </div>
</template>
