<script setup>
import { ref } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useUiStore } from '../stores/ui.js'
import { useFlagStore } from '../stores/flags.js'
import { useTranslationStore } from '../stores/translation.js'
import { useEventsStore } from '../stores/events.js'
import { buildCaseFile, downloadCaseFile, readCaseFile } from '../lib/caseFile.js'
import Icon from './Icon.vue'

const ws = useWorkspaceStore()
const ui = useUiStore()
const flags = useFlagStore()
const translation = useTranslationStore()
const events = useEventsStore()
const loadInput = ref(null)
// Base-relative so the icon resolves whether served from a bucket root or sub-path.
const base = import.meta.env.BASE_URL

function toggleTheme() {
  ui.theme = ui.theme === 'dark' ? 'light' : 'dark'
}

async function saveCase() {
  const caseObj = buildCaseFile({
    sessions: ws.sessions,
    eventsBySession: events.eventsBySession,
    openTabs: ws.openTabs,
    superOpen: ws.superOpen,
    view: ws.mode,
    ui: ui.snapshot(),
    flags: flags.snapshot(),
    translation: translation.snapshot(),
  })
  await downloadCaseFile(caseObj)
}

async function onLoad(e) {
  const file = e.target.files[0]
  if (!file) return
  try {
    ws.loadCase(await readCaseFile(file))
  } catch (err) {
    alert('Failed to load case file: ' + err.message)
  }
  e.target.value = ''
}
</script>

<template>
  <div class="flex items-center gap-3 border-b border-border bg-surface2 px-3 py-1.5 text-xs">
    <img :src="`${base}favicon.png`" alt="" class="h-5 w-5 shrink-0" />
    <span class="text-sm font-semibold tracking-wide text-fg">ASF Triage</span>
    <span class="hidden text-muted sm:inline">Agent Session Forensics</span>

    <div class="ml-auto flex items-center gap-2">
      <button
        class="flex items-center gap-1 rounded border border-border px-2 py-1 text-fg hover:bg-surface"
        :title="ui.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'"
        @click="toggleTheme"
      >
        <Icon :name="ui.theme === 'dark' ? 'sun' : 'moon'" />
        <span class="hidden sm:inline">{{ ui.theme === 'dark' ? 'Light' : 'Dark' }}</span>
      </button>
      <button
        v-if="ws.hasSessions"
        class="rounded border border-border px-2 py-1 text-fg hover:bg-surface"
        title="Save case"
        @click="saveCase"
      >
        <Icon name="download" :size="14" class="sm:hidden" />
        <span class="hidden sm:inline">Save case</span>
      </button>
      <button class="rounded border border-border px-2 py-1 text-fg hover:bg-surface" title="Load case" @click="loadInput.click()">
        <Icon name="upload" :size="14" class="sm:hidden" />
        <span class="hidden sm:inline">Load case</span>
      </button>
      <input ref="loadInput" type="file" accept=".json,.gz" class="hidden" @change="onLoad" />
      <button
        v-if="ws.hasSessions"
        class="flex items-center rounded border border-border p-1 text-fg hover:bg-surface"
        title="Clear session"
        @click="ws.reset()"
      >
        <Icon name="close" />
      </button>
    </div>
  </div>
</template>
