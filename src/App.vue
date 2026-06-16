<script setup>
import { computed, ref, watch } from 'vue'
import { useWorkspaceStore } from './stores/workspace.js'
import { useUiStore } from './stores/ui.js'
import { useScopedSelectAll } from './composables/useScopedSelectAll.js'
import DropZone from './components/DropZone.vue'
import SessionPicker from './components/SessionPicker.vue'
import Workspace from './components/Workspace.vue'
import SuperTimeline from './components/SuperTimeline.vue'
import TopBar from './components/TopBar.vue'
import TabBar from './components/TabBar.vue'
import SessionToolbar from './components/SessionToolbar.vue'
import SearchBar from './components/SearchBar.vue'
import FlagNavPanel from './components/FlagNavPanel.vue'
import GlobalActivityTimeline from './components/GlobalActivityTimeline.vue'
import IngestOverlay from './components/IngestOverlay.vue'
import RedactionSettingsModal from './components/RedactionSettingsModal.vue'
import SelectionContextMenu from './components/SelectionContextMenu.vue'
import Footer from './components/Footer.vue'

const ws = useWorkspaceStore()
const ui = useUiStore()
const showFlags = ref(false)
const showActivity = ref(false)
const showRedaction = ref(false)

const empty = computed(() => !ws.hasSessions && !ws.ingesting)

// Ctrl/Cmd+A selects the card the caret is in (not the whole page); see composable.
useScopedSelectAll()

// Apply the theme on <html> so the CSS variables cascade to body and overlays.
watch(
  () => ui.theme,
  (t) => {
    document.documentElement.classList.remove('theme-dark', 'theme-light')
    document.documentElement.classList.add(t === 'light' ? 'theme-light' : 'theme-dark')
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden bg-bg text-fg">
    <TopBar />

    <template v-if="empty">
      <DropZone full />
    </template>

    <template v-else>
      <TabBar />
      <SessionToolbar
        @open-flags="showFlags = true"
        @open-activity="showActivity = true"
        @open-redaction="showRedaction = true"
      />

      <div class="relative min-h-0 flex-1">
        <SessionPicker v-if="ws.mode === 'picker'" />
        <SuperTimeline v-else-if="ws.mode === 'super'" />
        <Workspace v-else />
        <!-- scoped to the content region: starts below the toolbar, stops above the SearchBar -->
        <FlagNavPanel v-if="showFlags" @close="showFlags = false" />
      </div>

      <SearchBar v-if="ws.mode === 'workspace' || ws.mode === 'super'" />

      <GlobalActivityTimeline v-if="showActivity" modal @close="showActivity = false" />
      <RedactionSettingsModal v-if="showRedaction" @close="showRedaction = false" />
    </template>

    <Footer />

    <SelectionContextMenu />
    <IngestOverlay v-if="ws.ingesting" />
  </div>
</template>
