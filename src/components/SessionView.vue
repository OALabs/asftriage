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
  if (!ui.systemCollapsed) return list
  return list.filter((e) => e.type !== EVENT_TYPES.SYSTEM)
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
