<script setup>
import { ref, watch, onUnmounted } from 'vue'
import { useSearchStore } from '../stores/search.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { EVENT_TYPES } from '../lib/constants.js'
import Icon from './Icon.vue'

const search = useSearchStore()
const ws = useWorkspaceStore()
const inputEl = ref(null)

function clearSearch() {
  search.query = ''
  search.run() // clear results immediately rather than waiting on the debounce
  inputEl.value?.focus() // keep focus so the user can keep typing
}

let debounce
watch(
  () => [search.query, search.typeScope, search.sessionScope, search.caseSensitive],
  () => {
    clearTimeout(debounce)
    debounce = setTimeout(() => search.run(), 180)
  },
)
onUnmounted(() => clearTimeout(debounce))

function go(dir) {
  const r = dir > 0 ? search.next() : search.prev()
  if (r) ws.requestScroll(r.sessionId, r.eventId)
}

function onEnter(e) {
  go(e.shiftKey ? -1 : 1)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2 border-t border-border bg-surface px-3 py-1.5 text-xs text-fg sm:flex-nowrap">
    <Icon name="search" :size="14" class="text-muted" />
    <div class="relative w-full sm:w-auto">
      <input
        ref="inputEl"
        v-model="search.query"
        placeholder="Search… (Enter / Shift+Enter to navigate)"
        class="w-full rounded border border-border bg-bg py-1 pl-2 pr-7 text-fg outline-none sm:w-72"
        @keydown.enter.prevent="onEnter"
        @keydown.escape="clearSearch"
      />
      <button
        v-if="search.query"
        type="button"
        aria-label="Clear search"
        title="Clear search"
        class="absolute right-1 top-1/2 flex -translate-y-1/2 items-center justify-center rounded p-0.5 text-muted hover:text-fg"
        @click="clearSearch"
      >
        <Icon name="close" :size="12" />
      </button>
    </div>

    <select v-model="search.typeScope" class="cf-select rounded border border-border bg-bg pl-2 py-1 text-fg">
      <option value="all">All types</option>
      <option :value="EVENT_TYPES.PROMPT">Prompts</option>
      <option :value="EVENT_TYPES.RESPONSE">Responses</option>
      <option :value="EVENT_TYPES.THINKING">Monologue</option>
      <option :value="EVENT_TYPES.TOOL">Tools</option>
      <option :value="EVENT_TYPES.AGENT">Agent</option>
      <option :value="EVENT_TYPES.SYSTEM">System</option>
    </select>

    <select v-model="search.sessionScope" class="cf-select rounded border border-border bg-bg pl-2 py-1 text-fg">
      <option value="current">{{ ws.mode === 'super' ? 'Supertimeline (all)' : 'Current session' }}</option>
      <option value="open">Open sessions</option>
      <option value="all">All loaded</option>
    </select>

    <label class="flex items-center gap-1">
      <input type="checkbox" v-model="search.caseSensitive" />
      <span class="text-muted">match case</span>
    </label>

    <span class="text-muted">
      <template v-if="search.query">{{ search.matchCount ? search.cursor + 1 : 0 }} / {{ search.matchCount }}</template>
    </span>

    <button class="self-stretch rounded border border-border px-2 hover:bg-surface2" title="Previous match" @click="go(-1)">
      <Icon name="chevron" :size="12" class="-rotate-90" />
    </button>
    <button class="self-stretch rounded border border-border px-2 hover:bg-surface2" title="Next match" @click="go(1)">
      <Icon name="chevron" :size="12" class="rotate-90" />
    </button>

    <span v-if="search.query && (search.sessionScope !== 'current' || ws.mode === 'super')" class="ml-auto text-muted">
      across {{ Object.keys(search.resultsBySession).length }} session(s)
    </span>
  </div>
</template>
