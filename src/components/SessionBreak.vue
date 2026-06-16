<script setup>
import { computed } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useFlagStore } from '../stores/flags.js'
import { SESSION_KIND } from '../lib/constants.js'
import { formatTsShort } from '../lib/time.js'
import Icon from './Icon.vue'

const props = defineProps({
  meta: { type: Object, required: true },
  index: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
})

const ui = useUiStore()
const flags = useFlagStore()

const toolTotal = computed(() =>
  Object.values(props.meta.toolHistogram || {}).reduce((a, b) => a + b, 0),
)
const flagCount = computed(() => (flags.bySession[props.meta.sessionId] || []).length)
</script>

<template>
  <!-- full-width page break between sessions; -mx-3 bleeds past the scroll padding -->
  <div class="my-4 -mx-3 border-y-2 border-dashed border-accentfg/60 bg-surface2 px-4 py-3">
    <div class="flex flex-wrap items-center gap-2 sm:flex-nowrap">
      <span
        class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
        :class="
          meta.kind === SESSION_KIND.HISTORY || meta.kind === SESSION_KIND.CODEX_HISTORY
            ? 'bg-surface text-accentfg'
            : 'bg-accent text-fg'
        "
        >{{ meta.kind }}</span
      >
      <span class="text-sm font-semibold text-fg">{{ meta.slug || meta.sessionId.slice(0, 8) }}</span>
      <span class="hidden font-mono text-[10px] text-muted sm:inline">{{ meta.sessionId }}</span>
      <span v-if="flagCount" class="flex items-center gap-0.5 text-xs text-muted">
        <Icon name="triangle" :size="11" /> {{ flagCount }}
      </span>
      <span v-if="total" class="ml-auto text-[10px] text-muted">session {{ index + 1 }} / {{ total }}</span>
    </div>

    <div class="mt-1 truncate text-xs text-muted">{{ meta.project || '—' }}</div>

    <div class="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-muted sm:gap-x-4">
      <span>{{ meta.eventCount.toLocaleString() }} events</span>
      <span>{{ toolTotal.toLocaleString() }} tool calls</span>
      <span>{{ (meta.models || []).join(', ') || '—' }}</span>
      <span>{{ formatTsShort(meta.startTs, ui.timezone) }} → {{ formatTsShort(meta.endTs, ui.timezone) }}</span>
    </div>

    <p v-if="meta.firstPrompt" class="mt-1.5 line-clamp-2 text-xs text-fg">{{ meta.firstPrompt }}</p>
  </div>
</template>
