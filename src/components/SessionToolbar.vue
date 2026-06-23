<script setup>
import { useWorkspaceStore } from '../stores/workspace.js'
import { useUiStore } from '../stores/ui.js'
import { useFlagStore } from '../stores/flags.js'
import { EVENT_TYPES } from '../lib/constants.js'
import { listTimezones } from '../lib/time.js'
import Icon from './Icon.vue'

const emit = defineEmits(['open-flags', 'open-activity', 'open-redaction'])
const ws = useWorkspaceStore()
const ui = useUiStore()
const flags = useFlagStore()
const tzs = listTimezones()

const typeLabels = [
  [EVENT_TYPES.PROMPT, 'Prompts'],
  [EVENT_TYPES.RESPONSE, 'Responses'],
  [EVENT_TYPES.THINKING, 'Monologue'],
  [EVENT_TYPES.TOOL, 'Tools'],
  [EVENT_TYPES.AGENT, 'Agent'],
]

function toggleType(type) {
  ui.collapseAllType(type, !ui.typeCollapsed[type])
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-surface px-3 py-1.5 text-xs">
    <!-- Flags is global: shown in every in-tab toolbar -->
    <button
      class="flex items-center gap-1 rounded border border-border px-2 py-1 text-fg hover:bg-surface2"
      @click="emit('open-flags')"
    >
      <Icon name="flag" />
      <span>Flags ({{ flags.flags.length }})</span>
    </button>

    <!-- view controls shown for any timeline view (single session or supertimeline) -->
    <template v-if="ws.mode === 'workspace' || ws.mode === 'super'">
      <div class="hidden h-4 w-px bg-border sm:block" />

      <button
        class="hidden items-center gap-1 rounded border border-border px-2 py-1 text-fg hover:bg-surface2 sm:flex"
        @click="emit('open-activity')"
      >
        <Icon name="activity" />
        <span>Activity</span>
      </button>

      <div class="hidden h-4 w-px bg-border sm:block" />

      <div class="flex items-center gap-1">
        <span class="text-muted">Collapse:</span>
        <button
          v-for="[type, lab] in typeLabels"
          :key="type"
          class="rounded px-2 py-1"
          :class="ui.typeCollapsed[type] ? 'bg-accent text-fg' : 'border border-border text-fg hover:bg-surface2'"
          @click="toggleType(type)"
        >
          {{ lab }}
        </button>
        <button
          class="rounded px-2 py-1"
          :class="ui.systemCollapsed ? 'bg-accent text-fg' : 'border border-border text-fg hover:bg-surface2'"
          title="Collapse system events"
          @click="ui.systemCollapsed = !ui.systemCollapsed"
        >
          System
        </button>
      </div>

      <div class="hidden h-4 w-px bg-border sm:block" />

      <div class="flex items-center gap-1">
        <label class="flex items-center gap-1 text-fg">
          <input type="checkbox" v-model="ui.redactionOn" />
          <span :class="ui.redactionOn ? 'font-medium text-accentfg' : ''">Redact</span>
        </label>
        <button
          class="rounded p-1 text-muted hover:bg-surface2 hover:text-fg"
          title="Configure redaction filters"
          @click="emit('open-redaction')"
        >
          <Icon name="gear" :size="13" />
        </button>
      </div>

      <label class="flex items-center gap-1 text-fg">
        <span class="text-muted">TZ:</span>
        <select v-model="ui.timezone" class="cf-select max-w-40 rounded border border-border bg-bg pl-2 py-1 text-fg">
          <option v-for="z in tzs" :key="z" :value="z">{{ z }}</option>
        </select>
      </label>

      <label class="flex items-center gap-1 text-fg">
        <span class="text-muted">Gap ≥</span>
        <input
          type="number"
          min="0"
          v-model.number="ui.gapThresholdMin"
          class="w-16 rounded border border-border bg-bg px-1 py-1 text-fg"
        />
        <span class="text-muted">min</span>
      </label>
    </template>
  </div>
</template>
