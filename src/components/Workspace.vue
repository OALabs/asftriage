<script setup>
import { computed } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import SessionView from './SessionView.vue'

const ws = useWorkspaceStore()

const activeMeta = computed(() => ws.sessions[ws.activeTab])
</script>

<template>
  <div class="flex h-full min-h-0">
    <div class="min-w-0 flex-1">
      <SessionView v-if="activeMeta" :key="activeMeta.sessionId" :session-id="activeMeta.sessionId" />
      <div v-else class="flex h-full items-center justify-center text-muted">No session selected</div>
    </div>
  </div>
</template>
