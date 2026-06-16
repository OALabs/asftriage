<script setup>
import { computed } from 'vue'
import { formatTsShort } from '../lib/time.js'
import { formatDuration } from '../lib/gaps.js'
import { useUiStore } from '../stores/ui.js'

const props = defineProps({ item: { type: Object, required: true } })
const ui = useUiStore()
const label = computed(() => formatDuration(props.item.durationMs))
</script>

<template>
  <!-- negative margin bleeds the bar past the scroll container padding so the
       break runs edge-to-edge across the page -->
  <div class="relative my-3 -mx-3 h-[6px] bg-muted/60">
    <span
      class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-muted"
    >
      {{ label }} gap (resume/idle) · {{ formatTsShort(item.fromTs, ui.timezone) }} → {{ formatTsShort(item.toTs, ui.timezone) }}
    </span>
  </div>
</template>
