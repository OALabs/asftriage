<script setup>
import { ref, computed, nextTick } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useFlagStore } from '../stores/flags.js'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useTranslationStore } from '../stores/translation.js'
import { formatTs } from '../lib/time.js'
import { EVENT_TYPES, FLAG_COLORS, typeColor, errorColor } from '../lib/constants.js'
import RichText from './RichText.vue'
import Icon from './Icon.vue'

const props = defineProps({
  event: { type: Object, required: true },
  nested: Boolean,
})

const ui = useUiStore()
const flags = useFlagStore()
const ws = useWorkspaceStore()
const translation = useTranslationStore()

const e = computed(() => props.event)
const collapsed = computed(() => ui.isCollapsed(e.value))
const flag = computed(() => flags.getFlag(e.value.id))
const showFlagEditor = ref(false)
const threadOpen = ref(false)
const noteDraft = ref('')
// Colour currently selected in the editor. Defaults to the session's last-used
// colour (red until the user changes it) so a new flag has a colour even before
// the swatches are touched.
const selectedColor = ref(flags.lastColor)

const LABELS = {
  [EVENT_TYPES.PROMPT]: 'User',
  [EVENT_TYPES.RESPONSE]: 'Assistant',
  [EVENT_TYPES.THINKING]: 'Thinking',
  [EVENT_TYPES.TOOL]: 'Tool',
  [EVENT_TYPES.SYSTEM]: 'System',
}
const isPrompt = computed(() => e.value.type === EVENT_TYPES.PROMPT)
const isTool = computed(() => e.value.type === EVENT_TYPES.TOOL)
const isTask = computed(() => isTool.value && e.value.toolName === 'Task')

const tColor = computed(() => typeColor(ui.theme, e.value.type))
const errColor = computed(() => errorColor(ui.theme))
const title = computed(() => (isTool.value ? e.value.toolName : LABELS[e.value.type] || 'Event'))

const tActive = computed(() => translation.isActive(e.value.id))
const tText = computed(() => translation.getTranslation(e.value.id))
// Tool boxes show two bodies (input + result); the result is translated under a
// derived key so a single toggle covers the whole box, not just the input.
const resultKey = computed(() => e.value.id + '#r')
const tResultText = computed(() => translation.getTranslation(resultKey.value))
function bodyText() {
  return tActive.value && tText.value != null ? tText.value : e.value.text || ''
}

async function onTranslate() {
  if (!translation.warned && !translation.isActive(e.value.id)) {
    if (!confirm('Translation sends this text to Google Translate (leaves your machine). Continue?')) return
    translation.acknowledgeWarning()
  }
  const turningOn = !translation.isActive(e.value.id)
  await translation.toggle(e.value.id, isTool.value ? e.value.toolInputText : e.value.text)
  // Keep the tool result's translation in sync with the input toggle.
  if (isTool.value && e.value.toolResultText && translation.isActive(resultKey.value) !== turningOn) {
    await translation.toggle(resultKey.value, e.value.toolResultText)
  }
}

const noteInput = ref(null)
function openEditor() {
  const opening = !showFlagEditor.value
  if (opening) {
    noteDraft.value = flag.value?.note || ''
    selectedColor.value = flag.value?.color || flags.lastColor
  }
  showFlagEditor.value = opening
  if (opening) {
    // after the editor renders, bring it onto the screen and focus the note
    nextTick(() => {
      const el = noteInput.value
      if (!el) return
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      el.focus()
      el.select()
    })
  }
}
function pickColor(color) {
  selectedColor.value = color
  flags.setLastColor(color)
  // Apply live so the flag (and its colour) appear immediately.
  flags.addOrUpdate({ sessionId: e.value.sessionId, eventId: e.value.id, color, note: noteDraft.value })
}
// Long boxes can push the editor far below the flag; on close/save jump back so
// the flag (top of the box) is visible again. Routed through the workspace scroll
// request so the virtualizer (not raw scrollIntoView) does the top-aligned jump.
function closeEditor() {
  showFlagEditor.value = false
  if (!props.nested) ws.requestScroll(e.value.sessionId, e.value.id, { align: 'start' })
}
function saveFlag() {
  flags.setLastColor(selectedColor.value)
  flags.addOrUpdate({ sessionId: e.value.sessionId, eventId: e.value.id, color: selectedColor.value, note: noteDraft.value })
  closeEditor()
}
function onNoteKeydown(ev) {
  // Enter saves; Shift+Enter inserts a newline.
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault()
    saveFlag()
  }
}
function removeFlag() {
  flags.remove(e.value.id)
  showFlagEditor.value = false
}
</script>

<template>
  <div class="mb-2">
    <!-- full-width colored line break for a flagged box -->
    <div v-if="flag" class="mb-1 h-[3px] w-full rounded" :style="{ background: flag.color }" />

    <div class="flex">
      <!-- left flag gutter / note margin (desktop only; on mobile the flag/note
           render as a line above the card — see below — to reclaim width) -->
      <div class="hidden w-24 shrink-0 px-1.5 pt-2 text-left text-[11px] leading-snug text-muted sm:block">
        <button v-if="flag" :title="flag.note || 'Edit flag'" class="mr-1 align-top" @click="openEditor">
          <Icon name="triangle" :size="13" :style="{ color: flag.color }" />
        </button>
        <!-- note begins on the flag's line, then wraps flush-left under it -->
        <span
          v-if="flag && flag.note"
          class="whitespace-pre-wrap break-words align-top"
          :title="flag.note"
        >{{ flag.note }}</span>
      </div>

      <!-- content column: prompts offset left (double margin gap), others centered -->
      <div class="min-w-0 flex-1 pl-0 sm:pl-6">
        <div :class="isPrompt ? 'mr-auto w-full pl-0 sm:w-[92%] sm:max-w-2xl sm:pl-6' : nested ? 'w-full' : 'mx-auto w-full max-w-3xl'">
          <!-- mobile-only: flag marker + note as a line above the card (the gutter is hidden on mobile) -->
          <div v-if="flag" class="mb-1 flex items-start gap-1 text-[11px] leading-snug text-muted sm:hidden">
            <button :title="flag.note || 'Edit flag'" class="shrink-0" @click="openEditor">
              <Icon name="triangle" :size="13" :style="{ color: flag.color }" />
            </button>
            <span v-if="flag.note" class="whitespace-pre-wrap break-words" :title="flag.note">{{ flag.note }}</span>
          </div>
          <div class="cf-card rounded border border-border bg-surface" :style="e.isError ? { borderColor: errColor } : {}">
            <!-- header -->
            <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs sm:flex-nowrap">
              <button class="text-muted hover:text-fg" @click="ui.toggleBox(e)">
                <Icon name="chevron" :size="16" :class="collapsed ? '' : 'rotate-90'" class="transition-transform" />
              </button>
              <span class="inline-block h-2.5 w-2.5 rounded-sm" :style="{ background: tColor }" />
              <span class="font-medium" :style="{ color: tColor }">{{ title }}</span>
              <span v-if="e.isError" class="rounded px-1 text-[10px]" :style="{ color: errColor }">error</span>
              <span v-if="e.isSlashCommand" class="rounded bg-surface2 px-1 text-[10px] text-accentfg">slash</span>
              <span v-if="isTask && e.agentType" class="rounded bg-surface2 px-1 text-[10px] text-accentfg">{{ e.agentType }}</span>
              <span class="font-mono text-[10px] text-muted">{{ formatTs(e.ts, ui.timezone) }}</span>

              <div class="ml-auto flex items-center gap-1">
                <button
                  class="rounded p-1 hover:bg-surface2"
                  :class="tActive ? 'text-accentfg' : 'text-muted'"
                  title="Translate to English"
                  @click="onTranslate"
                >
                  <Icon v-if="!translation.isPending(e.id)" name="translate" :size="14" />
                  <span v-else class="text-[10px]">…</span>
                </button>
                <button
                  class="rounded p-1 hover:bg-surface2"
                  :class="flag ? '' : 'text-muted'"
                  :style="flag ? { color: flag.color } : {}"
                  title="Flag"
                  @click="openEditor"
                >
                  <Icon name="flag" :size="14" />
                </button>
              </div>
            </div>

            <!-- body -->
            <div v-if="!collapsed" class="cf-card-body border-t border-border px-2 py-2 sm:px-3">
              <template v-if="isTool">
                <div class="mb-1 text-[11px] uppercase tracking-wide text-muted">Input</div>
                <RichText :text="tActive && tText != null ? tText : e.toolInputText" :event-id="e.id" mono :max-chars="4000" />

                <template v-if="isTask">
                  <button
                    v-if="e.thread"
                    class="mt-2 rounded border border-border px-2 py-0.5 text-[11px] text-accentfg hover:bg-surface2"
                    @click="threadOpen = !threadOpen"
                  >
                    {{ threadOpen ? 'Hide' : 'Expand' }} sub-agent thread ({{ e.thread.length }} events)
                  </button>
                  <span v-else class="mt-2 block text-[11px] text-muted">No sub-agent transcript inlined in this log.</span>

                  <div v-if="threadOpen && e.thread && ui.showSidechain" class="mt-2 border-l-2 border-border pl-1 sm:pl-2">
                    <EventBox v-for="se in e.thread" :key="se.id" :event="se" nested />
                  </div>
                </template>

                <template v-if="e.toolResultText">
                  <div class="mb-1 mt-2 text-[11px] uppercase tracking-wide" :style="e.isError ? { color: errColor } : {}" :class="e.isError ? '' : 'text-muted'">
                    {{ e.isError ? 'Result (error)' : 'Result' }}
                  </div>
                  <RichText :text="tActive && tResultText != null ? tResultText : e.toolResultText" :event-id="e.id" mono :max-chars="4000" />
                </template>
              </template>

              <RichText v-else :text="bodyText()" :event-id="e.id" :mono="e.type === EVENT_TYPES.THINKING" />
            </div>
          </div>

          <!-- flag editor -->
          <div v-if="showFlagEditor" class="mt-1 rounded border border-border bg-surface p-2 text-xs">
            <div class="mb-2 flex items-center gap-1">
              <button
                v-for="c in FLAG_COLORS"
                :key="c.name"
                class="h-5 w-5 rounded-full border-2"
                :style="{ background: c.value, borderColor: selectedColor === c.value ? 'var(--fg)' : 'transparent' }"
                :title="c.name"
                @click="pickColor(c.value)"
              />
              <span class="ml-2 text-muted">pick a color to flag</span>
            </div>
            <textarea
              ref="noteInput"
              v-model="noteDraft"
              placeholder="Note… (Enter to save, Shift+Enter for newline)"
              rows="2"
              class="w-full rounded border border-border bg-bg p-1 text-fg outline-none"
              @keydown="onNoteKeydown"
            />
            <div class="mt-1 flex items-center justify-between">
              <button v-if="flag" class="hover:underline" :style="{ color: errColor }" @click="removeFlag">Delete flag</button>
              <span v-else></span>
              <div class="flex items-center gap-1">
                <button class="rounded bg-surface2 px-2 py-0.5 text-fg hover:opacity-80" @click="closeEditor">Close</button>
                <button class="rounded bg-accent px-2 py-0.5 text-fg hover:opacity-80" @click="saveFlag">Save</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
