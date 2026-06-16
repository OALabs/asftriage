<script setup>
import { computed } from 'vue'

const props = defineProps({
  histogram: { type: Object, default: () => ({}) },
  expanded: Boolean,
})

const bars = computed(() => {
  const entries = Object.entries(props.histogram || {}).sort((a, b) => b[1] - a[1])
  const max = entries.length ? entries[0][1] : 1
  return entries.map(([name, count]) => ({ name, count, pct: (count / max) * 100 }))
})
</script>

<template>
  <div>
    <div v-if="!bars.length" class="text-muted">No tool calls</div>
    <div v-else class="space-y-1" :class="expanded ? '' : 'max-h-40 overflow-y-auto pr-1'">
      <div v-for="b in bars" :key="b.name" class="flex items-center gap-2">
        <span class="w-32 shrink-0 truncate text-[11px] text-fg">{{ b.name }}</span>
        <div class="h-3 flex-1 overflow-hidden rounded bg-surface2">
          <div class="h-full rounded" style="background: var(--accent-fg)" :style="{ width: b.pct + '%' }" />
        </div>
        <span class="w-12 shrink-0 text-right text-[11px] text-muted">{{ b.count }}</span>
      </div>
    </div>
  </div>
</template>
