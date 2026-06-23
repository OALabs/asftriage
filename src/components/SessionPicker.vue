<script setup>
import { ref, computed } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useFlagStore } from '../stores/flags.js'
import { SESSION_KIND, EVENT_TYPES, typeColor, errorColor } from '../lib/constants.js'
import { formatTsShort } from '../lib/time.js'
import { useUiStore } from '../stores/ui.js'
import { unattachedTotal, unattachedTooltip, unattachedLabel } from '../lib/unattached.js'
import GlobalActivityTimeline from './GlobalActivityTimeline.vue'
import AddLogsCard from './AddLogsCard.vue'
import Icon from './Icon.vue'

const ws = useWorkspaceStore()
const flags = useFlagStore()
const ui = useUiStore()

const agentColor = computed(() => typeColor(ui.theme, EVENT_TYPES.AGENT))
const warnColor = computed(() => errorColor(ui.theme))

const filter = ref('')
const sortBy = ref('start')

const sessions = computed(() => {
  let list = ws.sessionList.slice()
  const q = filter.value.toLowerCase()
  if (q) {
    list = list.filter(
      (s) =>
        s.sessionId.toLowerCase().includes(q) ||
        (s.slug || '').toLowerCase().includes(q) ||
        (s.project || '').toLowerCase().includes(q) ||
        (s.firstPrompt || '').toLowerCase().includes(q),
    )
  }
  list.sort((a, b) => {
    if (sortBy.value === 'events') return b.eventCount - a.eventCount
    if (sortBy.value === 'tools') return toolCount(b) - toolCount(a)
    return (a.startTs || 0) - (b.startTs || 0)
  })
  return list
})

function toolCount(s) {
  return Object.values(s.toolHistogram || {}).reduce((a, b) => a + b, 0)
}
function topTools(s) {
  return Object.entries(s.toolHistogram || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
}
function flagCount(sessionId) {
  return (flags.bySession[sessionId] || []).length
}
// Agent calls are NOT in toolHistogram (they're their own type), so the count
// surfaces here separately. Forensic signal: how many sub-agent runs happened.
function agentCount(s) {
  return (s.perType && s.perType[EVENT_TYPES.AGENT]) || 0
}
</script>

<template>
  <div class="h-full overflow-y-auto bg-bg p-4">
    <GlobalActivityTimeline class="mb-4 hidden sm:block" />

    <div class="mb-3 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
      <input
        v-model="filter"
        placeholder="Filter sessions (id, slug, project, first prompt)…"
        class="flex-1 rounded border border-border bg-surface px-3 py-2 text-sm text-fg outline-none"
      />
      <select v-model="sortBy" class="cf-select rounded border border-border bg-surface pl-2 py-2 text-sm text-fg">
        <option value="start">Sort: start time</option>
        <option value="events">Sort: events</option>
        <option value="tools">Sort: tool calls</option>
      </select>
      <button
        v-if="ws.hasMultipleSessions"
        class="flex items-center gap-1 rounded border border-border px-3 py-2 text-sm text-fg hover:bg-surface2"
        title="Combine all sessions into one scrollable view"
        @click="ws.openSuperTimeline()"
      >
        <Icon name="activity" :size="13" /> Supertimeline
      </button>
      <span class="text-sm text-muted">{{ sessions.length }} sessions</span>
    </div>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      <!-- Pinned upload card: drop/pick more logs to merge into the current case. -->
      <AddLogsCard />
      <div
        v-for="s in sessions"
        :key="s.sessionId"
        class="flex flex-col rounded border border-border bg-surface p-4 transition hover:border-accentfg"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                :class="
                  s.kind === SESSION_KIND.HISTORY || s.kind === SESSION_KIND.CODEX_HISTORY
                    ? 'bg-surface2 text-accentfg'
                    : 'bg-accent text-fg'
                "
                >{{ s.kind }}</span
              >
              <span class="truncate text-sm font-medium text-fg">{{ s.slug || s.sessionId.slice(0, 8) }}</span>
              <span v-if="flagCount(s.sessionId)" class="flex items-center gap-0.5 text-xs text-muted">
                <Icon name="triangle" :size="10" /> {{ flagCount(s.sessionId) }}
              </span>
            </div>
            <div class="mt-0.5 truncate font-mono text-[11px] text-muted">{{ s.sessionId }}</div>
          </div>
        </div>

        <div class="mt-2 truncate text-xs text-muted">{{ s.project || '—' }}</div>
        <p class="mt-2 line-clamp-2 text-xs text-fg">{{ s.firstPrompt || '(no prompt)' }}</p>

        <div class="mt-3 grid grid-cols-2 gap-1 text-[11px] text-muted">
          <span>{{ s.eventCount.toLocaleString() }} events</span>
          <span>{{ toolCount(s).toLocaleString() }} tool calls</span>
          <span v-if="agentCount(s) > 0" class="font-medium" :style="{ color: agentColor }">
            {{ agentCount(s) }} agent call{{ agentCount(s) === 1 ? '' : 's' }}
          </span>
          <span
            v-if="unattachedTotal(s) > 0"
            class="flex items-center gap-1 font-medium"
            :style="{ color: warnColor }"
            :title="unattachedTooltip(s)"
          >
            <Icon name="warning" :size="10" />
            {{ unattachedLabel(s) }}
          </span>
          <span class="col-span-2 truncate">{{ (s.models || []).join(', ') || '—' }}</span>
          <span class="col-span-2">{{ formatTsShort(s.startTs, ui.timezone) }} → {{ formatTsShort(s.endTs, ui.timezone) }}</span>
        </div>

        <div v-if="topTools(s).length" class="mt-2 flex flex-wrap gap-1">
          <span v-for="[name, count] in topTools(s)" :key="name" class="rounded bg-surface2 px-1.5 py-0.5 text-[10px] text-fg">
            {{ name }} ×{{ count }}
          </span>
        </div>

        <div class="mt-3 flex gap-2">
          <button class="flex-1 rounded px-3 py-1.5 text-xs font-medium text-fg" style="background: var(--accent)" @click="ws.openSession(s.sessionId)">
            Open
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
