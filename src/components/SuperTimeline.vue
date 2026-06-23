<script setup>
import { ref, computed, watch, nextTick, toRaw } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useUiStore } from '../stores/ui.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useEventsStore } from '../stores/events.js'
import { withGapDividers } from '../lib/gaps.js'
import { estimateItemSize, VIRTUAL_OVERSCAN } from '../lib/sizing.js'
import { useTimelineScroll } from '../composables/useTimelineScroll.js'
import { EVENT_TYPES } from '../lib/constants.js'
import EventBox from './EventBox.vue'
import GapDivider from './GapDivider.vue'
import SessionBreak from './SessionBreak.vue'
import Minimap from './Minimap.vue'

const ui = useUiStore()
const ws = useWorkspaceStore()
const events = useEventsStore()
const scrollEl = ref(null)

// Sessions stitched together in start-time order (matching the picker default).
const orderedSessions = computed(() =>
  ws.sessionList.slice().sort((a, b) => (a.startTs || 0) - (b.startTs || 0)),
)

// One combined render list: a session-header page-break, then that session's
// events (with intra-session gap dividers), repeated for every session.
const items = computed(() => {
  const out = []
  const sessions = orderedSessions.value
  sessions.forEach((meta, si) => {
    out.push({
      kind: 'session-header',
      id: `sh-${meta.sessionId}`,
      sessionId: meta.sessionId,
      meta,
      index: si,
      total: sessions.length,
    })
    let list = events.getEvents(meta.sessionId)
    const dropSystem = ui.systemCollapsed
    const threadExpanded = ui.threadExpanded
    list = list.filter((e) => {
      if (dropSystem && e.type === EVENT_TYPES.SYSTEM) return false
      if (e.parentEventId && !threadExpanded[e.parentEventId]) return false
      return true
    })
    for (const it of withGapDividers(list, ui.gapThresholdMin)) out.push(it)
  })
  return out
})

// Non-reactive snapshot for the virtualizer's hot-path callbacks (see Timeline.vue):
// indexing the reactive computed value O(n) per measurement recompute would do a
// tracked reactive read per item — millions of Vue get() calls during a drag.
let rawItems = toRaw(items.value)
watch(items, (v) => {
  rawItems = toRaw(v)
})
// Stable, cheap function references — must not allocate, read reactive state, or
// change identity between options recomputes.
const estimateSize = (i) => estimateItemSize(rawItems[i])
const getItemKey = (i) => rawItems[i]?.id ?? i

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: items.value.length,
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
  items.value.forEach((it, i) => (m[it.id] = i))
  return m
})

const { scrollToEvent } = useTimelineScroll({ rowVirtualizer, scrollEl, items, indexById })

function scrollToSession(sessionId) {
  const idx = indexById.value[`sh-${sessionId}`]
  if (idx != null) rowVirtualizer.value.scrollToIndex(idx, { align: 'start' })
}

// honor scroll requests (search / flags / activity) while the supertimeline is shown
watch(
  () => ws.scrollRequest,
  (req) => {
    if (req) nextTick(() => scrollToEvent(req.eventId, req.align))
  },
)

// Re-measure when ANY per-type collapse toggle changes row heights. Deep watch
// on the reactive map so new EVENT_TYPES are picked up without touching this
// file (the previous hardcoded key list silently missed AGENT).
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
  <div class="flex h-full min-h-0 flex-col">
    <!-- jump-to-session strip -->
    <div class="flex items-center gap-2 overflow-x-auto border-b border-border bg-surface px-3 py-1.5 text-xs">
      <span class="shrink-0 font-medium text-fg">Supertimeline</span>
      <span class="shrink-0 text-muted">{{ orderedSessions.length }} sessions</span>
      <div class="h-4 w-px bg-border" />
      <span class="shrink-0 text-muted">Jump:</span>
      <button
        v-for="(m, i) in orderedSessions"
        :key="m.sessionId"
        class="shrink-0 rounded border border-border px-2 py-0.5 text-fg hover:bg-surface2"
        :title="m.sessionId"
        @click="scrollToSession(m.sessionId)"
      >
        {{ i + 1 }}. {{ m.slug || m.sessionId.slice(0, 8) }}
      </button>
    </div>

    <div class="relative flex min-h-0 flex-1">
      <div ref="scrollEl" class="relative min-w-0 flex-1 overflow-y-auto px-3 py-3">
        <div v-if="!items.length" class="flex h-full items-center justify-center text-muted">
          No sessions loaded
        </div>
        <!-- ruled margin: viewport-height sticky overlay, not a full-scroll-height
             element (see Timeline.vue) so the compositor can tile the scroll surface. -->
        <div class="pointer-events-none sticky top-0 z-0 h-0">
          <!-- -top-3 cancels the scroll container's py-3 top padding (no top gap);
               h-screen overshoots the bottom (clipped, no bottom gap). -->
          <div class="absolute left-24 -top-3 hidden h-screen border-l border-dotted border-muted sm:block" />
        </div>
        <div :style="{ height: totalSize + 'px', position: 'relative', width: '100%' }">
          <div
            v-for="vrow in virtualRows"
            :key="items[vrow.index].id"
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
            <SessionBreak
              v-if="items[vrow.index].kind === 'session-header'"
              :meta="items[vrow.index].meta"
              :index="items[vrow.index].index"
              :total="items[vrow.index].total"
            />
            <GapDivider v-else-if="items[vrow.index].kind === 'gap'" :item="items[vrow.index]" />
            <EventBox v-else :event="items[vrow.index].event" />
          </div>
        </div>
      </div>

      <Minimap
        :items="items"
        :total-size="totalSize"
        :scroll-offset="scrollOffset"
        :viewport="scrollEl ? scrollEl.clientHeight : 0"
        @seek="scrollToFraction"
      />
    </div>
  </div>
</template>
