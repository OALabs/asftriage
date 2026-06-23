<script setup>
import { ref } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import { readCaseFile } from '../lib/caseFile.js'
import { useFileDrop } from '../composables/useFileDrop.js'
import Icon from './Icon.vue'

// Pinned to the top-left of the session grid (same card footprint as a session
// card). Dropping or picking logs here MERGES them into the existing workspace —
// sessions update, sub-agent transcripts attach to their parents, new sessions
// appear — without resetting any of the analyst's work.
const ws = useWorkspaceStore()
const notice = ref('')

async function handleAdd(files) {
  // "Add" means logs only. A saved .json case would REPLACE the workspace, which
  // is never what adding means — verify and skip those. Crucially, do NOT treat
  // agent-*.meta.json sidecars (also .json) as cases: they're required for
  // sub-agent correlation and must pass through to the parser.
  notice.value = ''
  const out = []
  let skippedCase = 0
  for (const f of files) {
    const name = f.name.toLowerCase()
    const maybeCase =
      /\.json(\.gz)?$/.test(name) && !/\.jsonl(\.gz)?$/.test(name) && !/\.meta\.json$/.test(name)
    if (maybeCase) {
      try {
        await readCaseFile(f) // throws unless it's a real case file
        skippedCase++
        continue
      } catch {
        /* not a case file — keep it as a normal log */
      }
    }
    out.push(f)
  }
  if (skippedCase) {
    notice.value = `Skipped ${skippedCase} case file${skippedCase === 1 ? '' : 's'} — open those from the landing page. Drop logs here to add them.`
  }
  if (out.length) ws.ingestFiles(out)
}

const { dragging, fileInput, onPick, onDrop } = useFileDrop(handleAdd)
</script>

<template>
  <div
    class="flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded border-2 border-dashed p-4 text-center transition"
    :class="dragging ? 'border-accentfg bg-surface2' : 'border-border bg-surface hover:border-muted'"
    @click="fileInput.click()"
    @dragover.prevent="dragging = true"
    @dragleave.prevent="dragging = false"
    @drop.prevent="onDrop"
  >
    <Icon name="upload" :size="20" class="text-muted" />
    <p class="mt-2 text-sm font-medium text-fg">Add more logs</p>
    <p class="mt-1 text-[11px] text-muted">
      Drop <code class="rounded bg-surface2 px-1">.jsonl</code> logs, a
      <code class="rounded bg-surface2 px-1">subagents/</code> folder, or click to choose. Merged into this case.
    </p>
    <p v-if="notice" class="mt-2 text-[11px] text-accentfg">{{ notice }}</p>
    <input ref="fileInput" type="file" multiple class="hidden" accept=".jsonl,.json,.gz,.bak" @change="onPick" />
  </div>
</template>
