<script setup>
import { useWorkspaceStore } from '../stores/workspace.js'
import Icon from './Icon.vue'

const ws = useWorkspaceStore()

function label(sid) {
  const m = ws.sessions[sid]
  return m ? m.slug || sid.slice(0, 8) : sid.slice(0, 8)
}
</script>

<template>
  <div class="flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-2 pt-1 text-xs">
    <!-- Sessions is always the first tab, visually distinct -->
    <button
      class="shrink-0 rounded-t border-x border-t px-3 py-1.5 font-medium sm:shrink"
      :class="
        ws.mode === 'picker'
          ? 'border-border bg-accent text-fg'
          : 'border-transparent bg-surface2 text-accentfg hover:bg-surface2/80'
      "
      @click="ws.goToPicker()"
    >
      Sessions
    </button>

    <!-- Supertimeline pinned tab, present whenever the combined view is open -->
    <div
      v-if="ws.superOpen"
      class="group flex shrink-0 items-center gap-1 rounded-t border-x border-t px-3 py-1.5 sm:shrink"
      :class="
        ws.mode === 'super'
          ? 'border-border bg-bg text-fg'
          : 'border-transparent text-muted hover:bg-surface2'
      "
    >
      <button class="flex items-center gap-1 font-medium" @click="ws.openSuperTimeline()">
        <Icon name="activity" :size="12" /> Supertimeline
      </button>
      <button class="ml-1 text-muted hover:text-red-500" title="Close supertimeline" @click.stop="ws.closeSuperTimeline()">
        <Icon name="close" :size="11" />
      </button>
    </div>

    <div
      v-for="sid in ws.openTabs"
      :key="sid"
      class="group flex shrink-0 items-center gap-1 rounded-t border-x border-t px-3 py-1.5 sm:shrink"
      :class="
        ws.mode === 'workspace' && sid === ws.activeTab
          ? 'border-border bg-bg text-fg'
          : 'border-transparent text-muted hover:bg-surface2'
      "
    >
      <button @click="ws.openSession(sid)">{{ label(sid) }}</button>
      <button class="ml-1 text-muted hover:text-red-500" title="Close tab" @click.stop="ws.closeTab(sid)">
        <Icon name="close" :size="11" />
      </button>
    </div>
  </div>
</template>
