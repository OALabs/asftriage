<script setup>
import { computed } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'

const ws = useWorkspaceStore()
const pct = computed(() => {
  const { loaded, total } = ws.progress
  return total ? Math.min(100, Math.round((loaded / total) * 100)) : 0
})
const mb = (n) => (n / 1_000_000).toFixed(1)
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
    <div class="w-[88vw] rounded-lg border border-border bg-surface p-4 shadow-2xl sm:w-96 sm:p-6">
      <div class="mb-2 flex items-center justify-between text-sm">
        <span class="font-medium text-fg">Parsing…</span>
        <span class="text-muted">{{ pct }}%</span>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-surface2">
        <div class="h-full transition-all" style="background: var(--accent-fg)" :style="{ width: pct + '%' }" />
      </div>
      <p class="mt-3 truncate text-xs text-muted">
        {{ ws.progress.fileName }} · {{ mb(ws.progress.loaded) }} / {{ mb(ws.progress.total) }} MB
      </p>
    </div>
  </div>
</template>
