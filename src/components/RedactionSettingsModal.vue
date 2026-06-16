<script setup>
import { ref, computed } from 'vue'
import { useUiStore } from '../stores/ui.js'
import Icon from './Icon.vue'

const emit = defineEmits(['close'])
const ui = useUiStore()

// Draft for the "add filter" row.
const draft = ref({ name: '', description: '', pattern: '', flags: 'g' })
const error = ref('')

const activeCount = computed(() => ui.activeRedactionFilters.length)

// Validate a regex source before adding so a typo doesn't silently match nothing.
function patternValid(src, flags) {
  try {
    new RegExp(src, flags || 'g')
    return true
  } catch {
    return false
  }
}

function addFilter() {
  error.value = ''
  const d = draft.value
  if (!d.pattern.trim()) {
    error.value = 'Pattern is required.'
    return
  }
  if (!patternValid(d.pattern, d.flags)) {
    error.value = 'Invalid regular expression.'
    return
  }
  ui.addRedactionFilter({
    name: d.name.trim() || 'Custom filter',
    description: d.description.trim() || 'Analyst-added filter',
    pattern: d.pattern,
    flags: d.flags.trim() || 'g',
  })
  draft.value = { name: '', description: '', pattern: '', flags: 'g' }
}
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-3 sm:p-8" @click.self="emit('close')">
    <div class="flex max-h-[82vh] w-[44rem] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-2xl">
      <div class="flex items-center justify-between border-b border-border px-3 py-2">
        <span class="flex items-center gap-2 text-sm font-medium text-fg">
          <Icon name="gear" :size="14" /> Redaction filters
          <span class="text-xs font-normal text-muted">({{ activeCount }} of {{ ui.redactionFilters.length }} active)</span>
        </span>
        <div class="flex items-center gap-2">
          <button class="rounded border border-border px-2 py-0.5 text-xs text-fg hover:bg-surface2" @click="ui.resetRedactionFilters()">
            Reset to defaults
          </button>
          <button class="rounded px-2 text-fg hover:bg-surface2" @click="emit('close')">
            <Icon name="close" :size="13" />
          </button>
        </div>
      </div>

      <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs">
        <label class="flex items-center gap-1.5 text-fg">
          <input type="checkbox" v-model="ui.redactionOn" />
          <span :class="ui.redactionOn ? 'font-medium text-accentfg' : ''">Redaction is {{ ui.redactionOn ? 'on' : 'off' }}</span>
        </label>
        <span class="text-muted">Toggle individual detectors, or add your own below.</span>
      </div>

      <!-- filter list -->
      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <div
          v-for="f in ui.redactionFilters"
          :key="f.id"
          class="mb-1.5 flex items-start gap-2 rounded border border-border bg-bg px-2 py-1.5 text-xs"
        >
          <input
            type="checkbox"
            class="mt-0.5"
            :checked="f.enabled !== false"
            @change="ui.setFilterEnabled(f.id, $event.target.checked)"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="font-medium text-fg">{{ f.name }}</span>
              <span v-if="!f.builtin" class="rounded bg-surface2 px-1 text-[10px] text-accentfg">custom</span>
            </div>
            <div class="text-muted">{{ f.description }}</div>
            <code class="mt-0.5 block break-all font-mono text-[11px] text-muted">/{{ f.pattern }}/{{ f.flags }}</code>
          </div>
          <button
            class="mt-0.5 rounded p-1 text-muted hover:bg-surface2 hover:text-fg"
            title="Remove filter"
            @click="ui.removeRedactionFilter(f.id)"
          >
            <Icon name="trash" :size="14" />
          </button>
        </div>
      </div>

      <!-- add new -->
      <div class="border-t border-border bg-surface px-3 py-2 text-xs">
        <div class="mb-1 flex items-center gap-1 font-medium text-fg">
          <Icon name="plus" :size="12" /> Add filter
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="draft.name"
            placeholder="Name"
            class="w-full rounded border border-border bg-bg px-2 py-1 text-fg outline-none sm:w-32"
          />
          <input
            v-model="draft.pattern"
            placeholder="Regex pattern (e.g. \bACME-\d{6}\b)"
            class="min-w-48 flex-1 rounded border border-border bg-bg px-2 py-1 font-mono text-fg outline-none"
            @keydown.enter.prevent="addFilter"
          />
          <input
            v-model="draft.flags"
            placeholder="flags"
            class="w-full rounded border border-border bg-bg px-2 py-1 font-mono text-fg outline-none sm:w-16"
          />
          <button class="rounded bg-accent px-3 py-1 text-fg hover:opacity-80" @click="addFilter">Add</button>
        </div>
        <input
          v-model="draft.description"
          placeholder="What does it match? (optional description)"
          class="mt-2 w-full rounded border border-border bg-bg px-2 py-1 text-fg outline-none"
        />
        <div v-if="error" class="mt-1 text-accentfg">{{ error }}</div>
      </div>
    </div>
  </div>
</template>
