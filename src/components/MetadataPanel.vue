<script setup>
import { ref, computed } from 'vue'
import { formatTsShort } from '../lib/time.js'
import { useUiStore } from '../stores/ui.js'
import { errorColor } from '../lib/constants.js'
import { unattachedTotal, unattachedTooltip, unattachedLabel } from '../lib/unattached.js'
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

const warnColor = computed(() => errorColor(ui.theme))
// Shared with SessionPicker via src/lib/unattached.js so chip text + tooltip
// branching stay consistent across surfaces.
const unattachedCount = computed(() => unattachedTotal(props.meta))
const unattachedTip = computed(() => unattachedTooltip(props.meta))
const unattachedText = computed(() => unattachedLabel(props.meta))
</script>

<template>
  <div class="border-b border-border bg-surface text-xs">
    <!-- Persistent banner: the analyst dropped only sub-agent sidecars (no
         main <sessionId>.jsonl), so what they see in the timeline is just
         orphan transcripts. Stays until they drop the missing main file or
         close the tab — partial-data state must remain front-of-mind. -->
    <div
      v-if="meta.mainFileMissing"
      class="flex items-start gap-2 border-b px-3 py-1.5 text-[11px]"
      :style="{ color: warnColor, borderColor: warnColor, background: 'transparent' }"
    >
      <Icon name="warning" :size="13" class="mt-0.5 shrink-0" />
      <span>
        No main transcript loaded — the timeline shows only sub-agent
        transcripts from sidecar files. Drop
        <span class="font-mono">{{ meta.sessionId }}.jsonl</span>
        to see the parent conversation.
      </span>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:flex-nowrap">
      <button class="flex items-center gap-2 hover:opacity-80" @click="collapsed = !collapsed">
        <Icon name="chevron" :size="15" :class="collapsed ? '' : 'rotate-90'" class="text-muted transition-transform" />
        <span class="font-medium text-fg">{{ meta.slug || meta.sessionId.slice(0, 8) }}</span>
        <span class="hidden font-mono text-[10px] text-muted sm:inline">{{ meta.sessionId }}</span>
      </button>
      <div class="flex items-center gap-2">
        <!-- Sub-agent transcripts referenced by Agent/Task calls in this session
             that we couldn't load (no matching sidecar files were dropped) or
             orphan sidechain records that didn't correlate. Forensic-tool signal:
             tell the analyst something is missing instead of silently hiding it.
             Tooltip is a single sentence — browser `title` newlines render as
             spaces in Chromium/WebKit, only Firefox honors them. -->
        <span
          v-if="unattachedCount > 0"
          class="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px]"
          :style="{ color: warnColor, borderColor: warnColor }"
          :title="unattachedTip"
        >
          <Icon name="warning" :size="11" />
          {{ unattachedText }}
        </span>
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
