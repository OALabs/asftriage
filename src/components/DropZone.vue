<script setup>
import { ref } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import { readCaseFile } from '../lib/caseFile.js'

defineProps({ full: Boolean })

const ws = useWorkspaceStore()
const dragging = ref(false)
const fileInput = ref(null)

// handleFiles snapshots the FileList synchronously (Array.from below), so it is safe
// to clear the input value right after — this lets re-picking the same file/folder
// (e.g. after a failed load) fire `change` again.
function onPick(e) {
  handleFiles(e.target.files)
  e.target.value = ''
}

async function handleFiles(fileList) {
  const files = Array.from(fileList)
  if (!files.length) return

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

function onDrop(e) {
  dragging.value = false
  if (e.dataTransfer?.items) {
    // support folder drops via webkitGetAsEntry where available
    const files = []
    const items = Array.from(e.dataTransfer.items)
    const entries = items.map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean)
    if (entries.some((en) => en.isDirectory)) {
      collectEntries(entries).then(handleFiles)
      return
    }
  }
  handleFiles(e.dataTransfer.files)
}

async function collectEntries(entries) {
  const out = []
  async function walk(entry) {
    if (entry.isFile) {
      await new Promise((res) => entry.file((f) => (out.push(f), res())))
    } else if (entry.isDirectory) {
      const reader = entry.createReader()
      const items = await new Promise((res) => reader.readEntries(res))
      for (const it of items) await walk(it)
    }
  }
  for (const e of entries) await walk(e)
  return out
}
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
