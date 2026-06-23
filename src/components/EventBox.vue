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
})

const ui = useUiStore()
const flags = useFlagStore()
const ws = useWorkspaceStore()
const translation = useTranslationStore()

const e = computed(() => props.event)
const collapsed = computed(() => ui.isCollapsed(e.value))
const flag = computed(() => flags.getFlag(e.value.id))
const showFlagEditor = ref(false)
const noteDraft = ref('')
// True when this box is a flattened sub-agent (child) event. The parent's
// thread-expansion toggle gates whether children render at all (filtered out of
// the timeline list when collapsed), so all we do here is show the indent.
const isNested = computed(() => !!e.value.parentEventId)
// Colour currently selected in the editor. Defaults to the session's last-used
// colour (red until the user changes it) so a new flag has a colour even before
// the swatches are touched.
const selectedColor = ref(flags.lastColor)

const LABELS = {
  [EVENT_TYPES.PROMPT]: 'User',
  [EVENT_TYPES.RESPONSE]: 'Assistant',
  [EVENT_TYPES.THINKING]: 'Thinking',
  [EVENT_TYPES.TOOL]: 'Tool',
  [EVENT_TYPES.AGENT]: 'Agent',
  [EVENT_TYPES.SYSTEM]: 'System',
}
const isPrompt = computed(() => e.value.type === EVENT_TYPES.PROMPT)
const isTool = computed(() => e.value.type === EVENT_TYPES.TOOL)
const isAgent = computed(() => e.value.type === EVENT_TYPES.AGENT)
// Synthetic Agent boxes created by normalize for sub-agent transcripts that
// had no parent Agent call. They have no tool input/result and carry context
// metadata about WHY they're orphans (compaction snapshot vs. genuinely
// orphan thread). EventBox uses these flags to swap the body content.
const isOrphan = computed(() => isAgent.value && !!e.value.isOrphan)
const isCompaction = computed(() => isOrphan.value && e.value.orphanReason === 'compaction')
const threadExpanded = computed(() => ui.isThreadExpanded(e.value.id))
// Child count is stamped on the parent during normalization (flattenThreads),
// so this is an O(1) read — not an O(events) scan per box. Previous render-time
// scans tanked scroll perf on transcripts with many Agent calls.
const threadCount = computed(() => (isAgent.value ? (e.value.threadChildCount || 0) : 0))
const hasThread = computed(() => threadCount.value > 0)

const tColor = computed(() => typeColor(ui.theme, e.value.type))
const errColor = computed(() => errorColor(ui.theme))
// Color bar painted down the left of every expanded sub-agent child event, so
// the analyst sees the thread's extent as a continuous warm-amber stripe.
const agentColor = computed(() => typeColor(ui.theme, EVENT_TYPES.AGENT))
// The bar shows on: (a) any nested sub-agent child event, AND (b) the Agent
// parent box itself when its thread is expanded — so the analyst sees a
// single continuous stripe from the parent down through all children.
const showAgentBar = computed(() => isNested.value || (isAgent.value && threadExpanded.value))
// Tool boxes use the raw toolName (Bash, Edit, …); Agent and everything else
// use the type's label so the header reads "Agent" rather than the underlying
// `Task`/`Agent` toolName string.
const title = computed(() => (isTool.value ? e.value.toolName : LABELS[e.value.type] || 'Event'))

const tActive = computed(() => translation.isActive(e.value.id))
const tText = computed(() => translation.getTranslation(e.value.id))
// Tool / Agent boxes show two bodies (input + result); the result is translated
// under a derived key so a single toggle covers the whole box, not just the
// input. Orphan Agent boxes have no tool input/result (the template renders a
// context banner instead), so translation only applies to the description text
// via the single primary key.
const resultKey = computed(() => e.value.id + '#r')
const tResultText = computed(() => translation.getTranslation(resultKey.value))
// A non-orphan Agent box uses the same input/result layout as a tool, so it
// needs the same split-key translation behavior. Without this, translating an
// Agent call would feed the combined `e.text` (input + result) into the input
// slot and leave the result slot untranslated.
const hasToolBodies = computed(() => (isTool.value || isAgent.value) && !isOrphan.value)
function bodyText() {
  return tActive.value && tText.value != null ? tText.value : e.value.text || ''
}

async function onTranslate() {
  if (!translation.warned && !translation.isActive(e.value.id)) {
    if (!confirm('Translation sends this text to Google Translate (leaves your machine). Continue?')) return
    translation.acknowledgeWarning()
  }
  const turningOn = !translation.isActive(e.value.id)
  await translation.toggle(e.value.id, hasToolBodies.value ? e.value.toolInputText : e.value.text)
  // Keep the result body's translation in sync with the input toggle.
  if (hasToolBodies.value && e.value.toolResultText && translation.isActive(resultKey.value) !== turningOn) {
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
  // Nested child events live inside an expanded parent thread; re-scrolling
  // to a child after closing its editor would yank the user out of context.
  if (!isNested.value) ws.requestScroll(e.value.sessionId, e.value.id, { align: 'start' })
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

      <!-- Content column. The warm-amber sub-agent bar is painted as an
           ABSOLUTELY POSITIONED overlay inside the column so toggling thread
           expansion doesn't shift any cards horizontally — column padding
           and content stay in identical positions whether the bar is shown
           or not. The overlay extends 8px past the row's bottom edge (into
           the outer wrapper's mb-2) so consecutive bars touch with no
           inter-row gap — UNLESS this is the last child of a thread, in
           which case it clamps at bottom:0 so the bar doesn't dangle past
           the row into space that doesn't carry the bar. -->
      <div class="relative min-w-0 flex-1 pl-0 sm:pl-6">
        <div
          v-if="showAgentBar"
          class="pointer-events-none absolute left-0 top-0 w-1"
          :style="{ bottom: e.isLastInThread ? '0' : '-0.5rem', background: agentColor }"
        />
        <!-- Flagged-box top accent line. Lives INSIDE the relative content
             column (not the outer wrapper) so the absolute bar overlay above
             can paint over its leftmost 4px — without this placement the bar
             visibly broke for ~7px above flagged child rows inside a thread. -->
        <div v-if="flag" class="mb-1 h-[3px] w-full rounded" :style="{ background: flag.color }" />
        <!-- Box width follows the event type:
             - User prompts AND Agent invocations: offset left, narrower column
               (they're the "start of a loop" — main loop for User, sub-agent
               loop for Agent).
             - Everything else (responses, thinking, tools, system): centered
               in the main column.
             Children inside an expanded sub-agent thread (`isNested`) follow
             the SAME pattern — a User prompt nested under an Agent still gets
             the offset-left treatment so the thread reads like a complete
             chat exchange. The colored bar on the outer wrapper marks the
             thread boundary visually; the inner layout stays consistent with
             top-level events. -->
        <div :class="(isPrompt || isAgent) ? 'mr-auto w-full pl-0 sm:w-[92%] sm:max-w-2xl sm:pl-6' : 'mx-auto w-full max-w-3xl'">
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
              <span
                v-if="isAgent && e.agentType"
                class="rounded bg-surface2 px-1 text-[10px] text-accentfg"
                :title="e.agentDescription || undefined"
              >{{ e.agentType }}</span>
              <!-- Orphan-state chip — distinguishes synthetic boxes (auto-
                   compaction snapshots, orphan sub-agent threads) from real
                   Agent calls so the analyst doesn't mistake them. Grey for
                   compaction (Claude Code internal mechanism), red for
                   genuine orphan threads (parent call missing / elsewhere). -->
              <span
                v-if="isOrphan"
                class="rounded border px-1 text-[10px]"
                :style="isCompaction
                  ? { color: 'var(--muted)', borderColor: 'var(--border)' }
                  : { color: errColor, borderColor: errColor }"
                :title="e.agentDescription || undefined"
              >{{ isCompaction ? 'compaction' : 'orphan' }}</span>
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
              <!-- Synthetic orphan box: no toolInput / toolResult to render
                   (it didn't come from a tool_use). Show a context banner
                   explaining what the box is, plus a structured summary of
                   compactMetadata when present (compaction-only). -->
              <template v-if="isOrphan">
                <div class="mb-1 text-[11px] uppercase tracking-wide text-muted">Context</div>
                <p class="text-xs text-fg">{{ e.agentDescription }}</p>
                <template v-if="e.compactionContext">
                  <div class="mb-1 mt-3 text-[11px] uppercase tracking-wide text-muted">Compaction metadata</div>
                  <dl class="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-[11px] text-fg">
                    <template v-for="(v, k) in e.compactionContext" :key="k">
                      <dt v-if="v != null && typeof v !== 'object'" class="text-muted">{{ k }}</dt>
                      <dd v-if="v != null && typeof v !== 'object'" class="font-mono">{{ v }}</dd>
                    </template>
                  </dl>
                </template>
              </template>

              <template v-else-if="isTool || isAgent">
                <div class="mb-1 text-[11px] uppercase tracking-wide text-muted">Input</div>
                <RichText :text="tActive && tText != null ? tText : e.toolInputText" :event-id="e.id" mono :max-chars="4000" />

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

          <!-- Sub-agent thread affordance — sits outside the card, below it.
               Either a full-width Expand/Hide button (when the sub-agent
               transcript was loaded and correlated) or a red full-width "no
               transcript loaded" warning. Both match the card's width and
               use the same chevron idiom as the box-collapse button so the
               affordance reads as "the expand control for this Agent box". -->
          <div v-if="isAgent" class="mt-1">
            <button
              v-if="hasThread"
              class="flex w-full items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-[11px] text-accentfg hover:bg-surface2"
              @click="ui.toggleThread(e.id)"
            >
              <Icon name="chevron" :size="14" :class="threadExpanded ? 'rotate-90' : ''" class="transition-transform" />
              <span>{{ threadExpanded ? 'Hide' : 'Expand' }} sub-agent thread ({{ threadCount }} events)</span>
            </button>
            <div
              v-else
              class="flex w-full items-center gap-2 rounded-md border bg-surface px-3 py-1.5 text-[11px]"
              :style="{ color: errColor, borderColor: errColor }"
            >
              <Icon name="warning" :size="14" />
              <span>No sub-agent transcript loaded for this call.</span>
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
