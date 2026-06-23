<script setup>
import { computed } from 'vue'
import { useEventsStore } from '../stores/events.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useUiStore } from '../stores/ui.js'
import { withGapDividers } from '../lib/gaps.js'
import { EVENT_TYPES } from '../lib/constants.js'
import MetadataPanel from './MetadataPanel.vue'
import Timeline from './Timeline.vue'

const props = defineProps({
  sessionId: { type: String, required: true },
})

const events = useEventsStore()
const ws = useWorkspaceStore()
const ui = useUiStore()

const meta = computed(() => ws.sessions[props.sessionId])

const filtered = computed(() => {
  const list = events.getEvents(props.sessionId)
  const dropSystem = ui.systemCollapsed
  // Touch reactive thread state so the computed re-runs on toggle. Reading a
  // reactive object's property keys would also work, but a getter on the store
  // keeps the dependency explicit.
  const threadExpanded = ui.threadExpanded
  return list.filter((e) => {
    if (dropSystem && e.type === EVENT_TYPES.SYSTEM) return false
    // Sub-agent child events: hide unless their parent's thread is expanded.
    if (e.parentEventId && !threadExpanded[e.parentEventId]) return false
    return true
  })
})

const renderList = computed(() => withGapDividers(filtered.value, ui.gapThresholdMin))
</script>

<template>
  <div class="flex h-full flex-col">
    <MetadataPanel v-if="meta" :meta="meta" />
    <div class="min-h-0 flex-1">
      <Timeline :session-id="sessionId" :items="renderList" />
    </div>
  </div>
</template>
