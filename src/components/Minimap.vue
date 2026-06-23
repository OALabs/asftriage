<script setup>
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useFlagStore } from '../stores/flags.js'
import { estimateItemSize } from '../lib/sizing.js'
import { typeColor, errorColor, EVENT_TYPES, LEFT_OFFSET_TYPES } from '../lib/constants.js'

const props = defineProps({
  items: { type: Array, required: true },
  totalSize: { type: Number, default: 0 },
  scrollOffset: { type: Number, default: 0 },
  viewport: { type: Number, default: 0 },
})
const emit = defineEmits(['seek'])

const ui = useUiStore()
const flags = useFlagStore()
const wrap = ref(null)
const canvas = ref(null)
let dpr = 1
let W = 0 // canvas CSS width, measured from the wrap element (see resize)
let H = 0

// The bars + flag ticks never change while scrolling — only the viewport
// rectangle does. Render the static content once into an offscreen layer and,
// per scroll frame, just blit it and stroke the viewport rect. This turns the
// per-scroll cost from O(items) (tens of thousands of fillRects) into O(1).
const layer = document.createElement('canvas')

// Cumulative estimated layout (shared heuristic with the virtualizer).
// Cached so per-scroll redraws don't re-walk tens of thousands of items.
let cached = { sizes: [], offsets: [], total: 1 }
function computeLayout() {
  const sizes = props.items.map((it) => estimateItemSize(it))
  const total = sizes.reduce((a, b) => a + b, 0) || 1
  const offsets = []
  let acc = 0
  for (const s of sizes) {
    offsets.push(acc)
    acc += s
  }
  cached = { sizes, offsets, total }
}

function resize() {
  if (!wrap.value || !canvas.value) return
  dpr = window.devicePixelRatio || 1
  // Measure width from the container so the canvas tracks the layout instead of a
  // hardcoded value that must be kept in sync with the Tailwind width class.
  W = wrap.value.clientWidth || W
  H = wrap.value.clientHeight
  canvas.value.width = W * dpr
  canvas.value.height = H * dpr
  canvas.value.style.width = W + 'px'
  canvas.value.style.height = H + 'px'
  computeLayout()
  drawLayer()
  draw()
}

// Expensive O(items) pass — only re-run on structural / flag / theme / size
// changes, never on scroll.
function drawLayer() {
  if (!H) return
  layer.width = W * dpr
  layer.height = H * dpr
  const ctx = layer.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)

  const { sizes, offsets, total } = cached
  // Hoist colors that don't vary per row out of the hot loop. fillStyle writes
  // re-parse the color string on every assignment in some browsers; on huge
  // sessions with tens of thousands of nested events this matters.
  const gapColor = typeColor(ui.theme, 'gap')
  const errColor = errorColor(ui.theme)
  const agentStrip = typeColor(ui.theme, EVENT_TYPES.AGENT)
  const headerColor = ui.theme === 'light' ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.6)'

  for (let i = 0; i < props.items.length; i++) {
    const it = props.items[i]
    const y = (offsets[i] / total) * H
    const h = Math.max(0.6, (sizes[i] / total) * H)
    if (it.kind === 'gap') {
      ctx.fillStyle = gapColor
      ctx.fillRect(0, y, W, Math.max(1.5, h))
      continue
    }
    // Supertimeline session page-breaks: a crisp full-width boundary line rather
    // than a solid band, so it reads as a separator without dominating the map.
    if (it.kind === 'session-header') {
      ctx.fillStyle = headerColor
      ctx.fillRect(0, y, W, 2)
      continue
    }
    const e = it.event
    ctx.fillStyle = e.isError ? errColor : typeColor(ui.theme, e.type)
    // Left-offset event types (prompt + agent) mirror the chat-style timeline
    // layout — both render in the same horizontal lane in the minimap.
    const x = LEFT_OFFSET_TYPES.has(e.type) ? 2 : 10
    ctx.fillRect(x, y, W - x - 4, h)
    // Sub-agent children (parentEventId set): paint a thin warm-amber strip at
    // the far left of the row so the analyst can locate sub-agent threads at
    // a glance in the minimap, matching the colored bar in the timeline.
    if (e.parentEventId) {
      ctx.fillStyle = agentStrip
      ctx.fillRect(0, y, 2, h)
    }
  }

  // flag ticks
  const flagged = flags.byEvent
  for (let i = 0; i < props.items.length; i++) {
    const it = props.items[i]
    if (it.kind !== 'event') continue
    const f = flagged[it.event.id]
    if (!f) continue
    const y = (offsets[i] / total) * H
    ctx.fillStyle = f.color
    ctx.fillRect(0, y - 1, W, 2.5)
  }
}

// Cheap O(1) per-scroll pass: blit the cached static layer, stroke the viewport.
function draw() {
  const ctx = canvas.value?.getContext('2d')
  if (!ctx || !H) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.value.width, canvas.value.height)
  ctx.drawImage(layer, 0, 0)

  // viewport rectangle (uses real virtualizer fractions)
  if (props.totalSize > 0) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const vy = (props.scrollOffset / props.totalSize) * H
    const vh = Math.max(8, (props.viewport / props.totalSize) * H)
    const light = ui.theme === 'light'
    ctx.strokeStyle = light ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.7)'
    ctx.lineWidth = 1
    ctx.fillStyle = light ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'
    ctx.fillRect(0, vy, W, vh)
    ctx.strokeRect(0.5, vy + 0.5, W - 1, vh - 1)
  }
}

let dragging = false
// Coalesce rapid drag mousemoves to one seek per animation frame so the timeline
// scroll stays in lockstep with the cursor (60fps). A trackpad/mouse can emit
// moves faster than a frame; without coalescing the scroll requests pile up.
let pendingY = null
let seekRaf = 0
function flushSeek() {
  seekRaf = 0
  if (pendingY == null || !canvas.value) return
  const rect = canvas.value.getBoundingClientRect()
  const f = Math.min(1, Math.max(0, (pendingY - rect.top) / rect.height))
  pendingY = null
  emit('seek', f)
}
function seekFromEvent(e) {
  pendingY = e.clientY
  if (!seekRaf) seekRaf = requestAnimationFrame(flushSeek)
}
function onDown(e) {
  dragging = true
  seekFromEvent(e)
}
function onMove(e) {
  if (dragging) seekFromEvent(e)
}
function onUp() {
  dragging = false
}

let ro
onMounted(async () => {
  await nextTick()
  resize()
  ro = new ResizeObserver(resize)
  if (wrap.value) ro.observe(wrap.value)
  window.addEventListener('mouseup', onUp)
  window.addEventListener('mousemove', onMove)
})
onBeforeUnmount(() => {
  ro && ro.disconnect()
  if (seekRaf) cancelAnimationFrame(seekRaf)
  window.removeEventListener('mouseup', onUp)
  window.removeEventListener('mousemove', onMove)
})

// Scroll/viewport changes only move the viewport rectangle — cheap blit + stroke.
watch(() => [props.scrollOffset, props.totalSize, props.viewport], draw)
// Flag/theme changes restyle the static bars/ticks — rebuild the layer. Deep so
// recolouring an existing flag (no count change) still updates; flags are few.
watch(
  () => [flags.flags, ui.theme],
  () => {
    drawLayer()
    draw()
  },
  { deep: true },
)
// Structural/size changes require recomputing the layout first. Watch the items
// array identity (not just its length): a same-length replacement — e.g. swapping
// to another session with an equal item count — still changes the layout.
watch(
  () => props.items,
  () => {
    computeLayout()
    drawLayer()
    draw()
  },
)
watch(
  () => ui.typeCollapsed,
  () => {
    computeLayout()
    drawLayer()
    draw()
  },
  { deep: true },
)
</script>

<template>
  <div ref="wrap" class="hidden h-full w-[70px] shrink-0 border-l border-border bg-surface sm:block">
    <canvas ref="canvas" class="block cursor-pointer" @mousedown="onDown" />
  </div>
</template>
