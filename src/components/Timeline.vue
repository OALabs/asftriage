<script setup>
import { ref, computed, watch, nextTick, toRaw } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useUiStore } from '../stores/ui.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { estimateItemSize, VIRTUAL_OVERSCAN } from '../lib/sizing.js'
import { useTimelineScroll } from '../composables/useTimelineScroll.js'
import EventBox from './EventBox.vue'
import GapDivider from './GapDivider.vue'
import Minimap from './Minimap.vue'

const props = defineProps({
  sessionId: { type: String, required: true },
  items: { type: Array, required: true }, // render list (events + gaps)
})

const ui = useUiStore()
const ws = useWorkspaceStore()
const scrollEl = ref(null)

// Non-reactive snapshot of the render list for the virtualizer's hot-path
// callbacks. estimateSize/getItemKey run O(n) inside tanstack's measurement loop
// (which recomputes per frame during a drag); indexing the *reactive* props.items
// there would do a tracked reactive read per item per recompute — millions of
// Vue get() calls during a drag. toRaw gives the plain array so indexing is free.
let rawItems = toRaw(props.items)
watch(
  () => props.items,
  (v) => {
    rawItems = toRaw(v)
  },
)
// Stable function references for the virtualizer (a fresh closure each options
// recompute would make tanstack reset its incremental-measurement frontier).
const estimateSize = (i) => estimateItemSize(rawItems[i])
// Key measured sizes by the stable item id, not the array index. When the render
// list changes composition (system-collapse filtering, gap dividers appearing/
// disappearing) the index→item mapping shifts; without a stable key tanstack would
// apply one row's cached height to a different row and the rows overlap.
const getItemKey = (i) => rawItems[i]?.id ?? i

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: props.items.length,
    getScrollElement: () => scrollEl.value,
    estimateSize,
    getItemKey,
    overscan: VIRTUAL_OVERSCAN,
  })),
)

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems())
const totalSize = computed(() => rowVirtualizer.value.getTotalSize())
const measureElement = (el) => rowVirtualizer.value.measureElement(el)

const indexById = computed(() => {
  const m = {}
  props.items.forEach((it, i) => (m[it.id] = i))
  return m
})

const items = computed(() => props.items)
const { scrollToEvent } = useTimelineScroll({ rowVirtualizer, scrollEl, items, indexById })

// scroll request from search / flags / activity timeline
watch(
  () => ws.scrollRequest,
  (req) => {
    if (req && req.sessionId === props.sessionId) {
      nextTick(() => scrollToEvent(req.eventId, req.align))
    }
  },
)

// Re-measure when ANY per-type collapse toggle changes box heights in place.
// Watching the reactive map deeply (instead of enumerating specific keys) means
// new EVENT_TYPES added in the future are picked up automatically — no need to
// remember to extend the watcher when a new type appears in `typeCollapsed`.
watch(
  () => ui.typeCollapsed,
  () => nextTick(() => rowVirtualizer.value.measure()),
  { deep: true },
)

const scrollOffset = computed(() => rowVirtualizer.value.scrollOffset || 0)
function scrollToFraction(f) {
  const target = f * totalSize.value
  if (scrollEl.value) scrollEl.value.scrollTop = target
}
</script>

<template>
  <div class="relative flex h-full">
    <div ref="scrollEl" class="relative min-w-0 flex-1 overflow-y-auto px-3 py-3">
      <!-- ruled notepaper margin: a viewport-height overlay pinned to the scroll
           viewport (sticky), NOT an element spanning the full multi-million-pixel
           scroll height. A full-height decorative border forces the compositor to
           treat the whole scroll surface as one giant layer instead of tiling it. -->
      <div class="pointer-events-none sticky top-0 z-0 h-0">
        <!-- -top-3 cancels the scroll container's py-3 top padding so the line
             reaches the very top of the viewport (no gap); h-screen overshoots the
             bottom (clipped) so there's no bottom gap either. -->
        <div class="absolute left-24 -top-3 hidden h-screen border-l border-dotted border-muted sm:block" />
      </div>
      <div :style="{ height: totalSize + 'px', position: 'relative', width: '100%' }">
        <div
          v-for="vrow in virtualRows"
          :key="props.items[vrow.index].id"
          :data-index="vrow.index"
          :ref="measureElement"
          :style="{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            transform: `translateY(${vrow.start}px)`,
          }"
        >
          <GapDivider v-if="props.items[vrow.index].kind === 'gap'" :item="props.items[vrow.index]" />
          <EventBox v-else :event="props.items[vrow.index].event" />
        </div>
      </div>
    </div>

    <Minimap
      :items="props.items"
      :total-size="totalSize"
      :scroll-offset="scrollOffset"
      :viewport="scrollEl ? scrollEl.clientHeight : 0"
      @seek="scrollToFraction"
    />
  </div>
</template>
