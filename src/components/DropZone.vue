<script setup>
import { useWorkspaceStore } from '../stores/workspace.js'
import { readCaseFile } from '../lib/caseFile.js'
import { useFileDrop } from '../composables/useFileDrop.js'

defineProps({ full: Boolean })

const ws = useWorkspaceStore()

async function handleFiles(files) {
  // A .json / .json.gz file is a saved case (the .json extension rules out the
  // .jsonl transcripts). readCaseFile validates it and throws if it isn't one,
  // in which case we fall through to normal log ingest.
  const caseLike = files.filter((f) => /\.json(\.gz)?$/i.test(f.name))
  for (const f of caseLike) {
    try {
      ws.loadCase(await readCaseFile(f))
      return
    } catch {
      /* not a valid case file — fall through to worker ingest */
    }
  }

  ws.ingestFiles(files)
}

const { dragging, fileInput, onPick, onDrop } = useFileDrop(handleFiles)
</script>

<template>
  <div
    :class="full ? 'flex min-h-0 flex-1 items-center justify-center bg-bg p-4 sm:p-10' : 'p-4'"
    @dragover.prevent="dragging = true"
    @dragleave.prevent="dragging = false"
    @drop.prevent="onDrop"
  >
    <div
      class="w-full max-w-2xl cursor-pointer rounded-lg border-2 border-dashed p-6 text-center transition sm:p-12"
      :class="dragging ? 'border-accentfg bg-surface' : 'border-border bg-surface hover:border-muted'"
      @click="fileInput.click()"
    >
      <p class="text-fg">
        Drop session <code class="rounded bg-surface2 px-1">.jsonl</code> logs, a
        <code class="rounded bg-surface2 px-1">history.jsonl</code>, a folder, or a saved
        <code class="rounded bg-surface2 px-1">.json</code> case file
      </p>
      <p class="mt-2 text-xs text-muted">…or click to choose files. Everything is processed locally in your browser.</p>
      <input
        ref="fileInput"
        type="file"
        multiple
        class="hidden"
        accept=".jsonl,.json,.gz,.bak"
        @change="onPick"
      />
    </div>
  </div>
</template>
