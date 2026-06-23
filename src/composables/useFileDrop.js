import { ref } from 'vue'

// Shared drag-drop + click-to-pick plumbing. Turns a drop (including folder drops
// via webkitGetAsEntry) or a file-input change into a flat File[] and hands it to
// `onFiles`. The two upload surfaces — the landing DropZone and the in-workspace
// "add logs" card — differ only in what they DO with the files, so the collection
// mechanics live here once.
export function useFileDrop(onFiles) {
  const dragging = ref(false)
  const fileInput = ref(null)

  function onPick(e) {
    // Snapshot synchronously, then clear the input so re-picking the same
    // file/folder fires `change` again (e.g. after a skipped/failed load).
    const files = Array.from(e.target.files)
    e.target.value = ''
    if (files.length) onFiles(files)
  }

  function onDrop(e) {
    dragging.value = false
    if (e.dataTransfer?.items) {
      // Folder drops: walk the directory tree via webkitGetAsEntry where available.
      const entries = Array.from(e.dataTransfer.items)
        .map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry())
        .filter(Boolean)
      if (entries.some((en) => en.isDirectory)) {
        collectEntries(entries).then((files) => files.length && onFiles(files))
        return
      }
    }
    const files = Array.from(e.dataTransfer.files)
    if (files.length) onFiles(files)
  }

  return { dragging, fileInput, onPick, onDrop }
}

// Recursively collect every File under the dropped entries.
async function collectEntries(entries) {
  const out = []
  async function walk(entry) {
    if (entry.isFile) {
      await new Promise((res) => entry.file((f) => (out.push(f), res())))
    } else if (entry.isDirectory) {
      const reader = entry.createReader()
      // DirectoryReader.readEntries returns at most ~100 entries per call, so loop
      // until it drains — a subagents/ folder or whole-project tree can hold far
      // more than one batch, and stopping at the first would silently drop logs.
      for (;;) {
        const items = await new Promise((res) => reader.readEntries(res))
        if (!items.length) break
        for (const it of items) await walk(it)
      }
    }
  }
  for (const e of entries) await walk(e)
  return out
}
