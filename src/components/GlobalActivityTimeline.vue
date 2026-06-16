<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useWorkspaceStore } from '../stores/workspace.js'
import { useEventsStore } from '../stores/events.js'
import { useFlagStore } from '../stores/flags.js'
import { useUiStore } from '../stores/ui.js'
import { formatTsShort } from '../lib/time.js'
import { typeColor } from '../lib/constants.js'
import Icon from './Icon.vue'

const props = defineProps({ modal: Boolean })
const emit = defineEmits(['close'])

const ws = useWorkspaceStore()
const events = useEventsStore()
const flags = useFlagStore()
const ui = useUiStore()

const canvas = ref(null)
const wrap = ref(null)
const tooltip = ref({ show: false, x: 0, y: 0, text: '' })

const LANE_H = 26
const PAD_L = 8
const PAD_R = 8
const PAD_T = 22
const PAD_B = 6
const BUCKETS = 240

// Sessions sorted by start time -> lanes.
const lanes = computed(() =>
  ws.sessionList
    .filter((s) => s.startTs != null)
    .slice()
    .sort((a, b) => a.startTs - b.startTs),
)

const fullDomain = computed(() => {
  let lo = Infinity
  let hi = -Infinity
  for (const s of lanes.value) {
    // endTs can be null (a session whose only timestamp is its start); fall back
    // to startTs so the domain never picks up a NaN bound.
    const end = s.endTs ?? s.startTs
    if (s.startTs < lo) lo = s.startTs
    if (end > hi) hi = end
  }
  return lo === Infinity ? [0, 1] : [lo, hi > lo ? hi : lo + 1]
})

const zoom = ref(null) // [t0, t1] or null for full
const domain = computed(() => zoom.value || fullDomain.value)

let dpr = 1
let width = 0
let height = 0
// The heatmap (axis + lanes + density + flags) is expensive to render but only
// changes on resize/zoom/data/theme — never while brushing. Cache it in an
// offscreen layer and, per brush frame, just blit it and stroke the selection.
const layer = document.createElement('canvas')

function resize() {
  const el = wrap.value
  if (!el || !canvas.value) return
  dpr = window.devicePixelRatio || 1
  width = el.clientWidth
  height = PAD_T + PAD_B + Math.max(1, lanes.value.length) * LANE_H
  canvas.value.width = width * dpr
  canvas.value.height = height * dpr
  canvas.value.style.width = width + 'px'
  canvas.value.style.height = height + 'px'
  drawStatic()
  draw()
}

function xForTime(t) {
  const [t0, t1] = domain.value
  const w = width - PAD_L - PAD_R
  return PAD_L + ((t - t0) / (t1 - t0)) * w
}
function timeForX(x) {
  const [t0, t1] = domain.value
  const w = width - PAD_L - PAD_R
  return t0 + ((x - PAD_L) / w) * (t1 - t0)
}

// Expensive O(lanes × events) render of the static heatmap into the cached layer.
function drawStatic() {
  if (!width || !height) return
  layer.width = width * dpr
  layer.height = height * dpr
  const ctx = layer.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const [t0, t1] = domain.value
  const span = t1 - t0
  const light = ui.theme === 'light'
  const pal = {
    axis: light ? '#888' : '#737373',
    grid: light ? '#e0e0e0' : '#262626',
    laneBg: light ? '#ececec' : '#1a1a1a',
    laneLabel: light ? '#555' : '#a3a3a3',
  }

  // axis ticks
  ctx.fillStyle = pal.axis
  ctx.font = '10px ui-monospace, monospace'
  const ticks = 6
  for (let i = 0; i <= ticks; i++) {
    const t = t0 + (span * i) / ticks
    const x = xForTime(t)
    ctx.strokeStyle = pal.grid
    ctx.beginPath()
    ctx.moveTo(x, PAD_T)
    ctx.lineTo(x, height - PAD_B)
    ctx.stroke()
    const label = formatTsShort(t, ui.timezone)
    ctx.fillStyle = pal.axis
    ctx.fillText(label, Math.min(Math.max(x - 50, 2), width - 100), 12)
  }

  lanes.value.forEach((s, i) => {
    const y = PAD_T + i * LANE_H
    const cy = y + LANE_H / 2
    // lane background span
    const xs = xForTime(Math.max(s.startTs, t0))
    const xe = xForTime(Math.min(s.endTs ?? s.startTs, t1))
    ctx.fillStyle = pal.laneBg
    ctx.fillRect(xs, y + 4, Math.max(1, xe - xs), LANE_H - 8)

    // density heatmap
    const evs = events.getEvents(s.sessionId)
    if (evs.length) {
      const counts = new Array(BUCKETS).fill(0)
      const typeAt = new Array(BUCKETS).fill(null)
      for (const e of evs) {
        if (e.ts == null || e.ts < t0 || e.ts > t1) continue
        const b = Math.min(BUCKETS - 1, Math.floor(((e.ts - t0) / span) * BUCKETS))
        counts[b]++
        typeAt[b] = e.type
      }
      const max = Math.max(1, ...counts)
      const bw = (width - PAD_L - PAD_R) / BUCKETS
      for (let b = 0; b < BUCKETS; b++) {
        if (!counts[b]) continue
        const intensity = 0.25 + 0.75 * (counts[b] / max)
        ctx.fillStyle = hexA(typeColor(ui.theme, typeAt[b]), intensity)
        const bx = PAD_L + b * bw
        ctx.fillRect(bx, y + 5, Math.max(1, bw), LANE_H - 10)
      }
    }

    // flags as ticks
    for (const f of flags.bySession[s.sessionId] || []) {
      const ev = evs.find((e) => e.id === f.eventId)
      if (ev && ev.ts != null) {
        ctx.fillStyle = f.color
        const fx = xForTime(ev.ts)
        ctx.fillRect(fx - 1, y + 2, 2, LANE_H - 4)
      }
    }

    // label
    ctx.fillStyle = pal.laneLabel
    ctx.font = '11px ui-sans-serif, system-ui'
    ctx.fillText(s.slug || s.sessionId.slice(0, 8), PAD_L + 4, cy + 3)
  })
}

// Cheap per-frame render: blit the cached heatmap, then stroke the brush selection.
function draw() {
  const ctx = canvas.value?.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.value.width, canvas.value.height)
  ctx.drawImage(layer, 0, 0)
  if (brush.active) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const x0 = Math.min(brush.x0, brush.x1)
    const x1 = Math.max(brush.x0, brush.x1)
    ctx.fillStyle = ui.theme === 'light' ? 'rgba(30,111,214,0.18)' : 'rgba(86,156,214,0.2)'
    ctx.fillRect(x0, PAD_T, x1 - x0, height - PAD_T - PAD_B)
  }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r},${g},${b},${a})`
}

// ---- interaction ----
const brush = { active: false, x0: 0, x1: 0, moved: false }

function laneAt(y) {
  const i = Math.floor((y - PAD_T) / LANE_H)
  return lanes.value[i] || null
}

// Canvas x for a pointer event, clamped to the canvas — works even when the drag
// extends past the canvas edge.
function eventX(e) {
  const rect = canvas.value.getBoundingClientRect()
  return Math.min(width, Math.max(0, e.clientX - rect.left))
}

function onDown(e) {
  brush.active = true
  brush.moved = false
  brush.x0 = eventX(e)
  brush.x1 = brush.x0
}
// Tooltip follows the cursor while it is over the canvas (separate from the brush,
// which is driven by window-level listeners so a drag can end anywhere).
function onHover(e) {
  const rect = canvas.value.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const s = laneAt(y)
  if (s) {
    tooltip.value = {
      show: true,
      x: x + 12,
      y: y + 12,
      text: `${s.slug || s.sessionId.slice(0, 8)} · ${formatTsShort(timeForX(x), ui.timezone)}`,
    }
  } else {
    tooltip.value.show = false
  }
}
function onDrag(e) {
  if (!brush.active) return
  const x = eventX(e)
  if (Math.abs(x - brush.x0) > 3) brush.moved = true
  brush.x1 = x
  draw()
}
function onUp(e) {
  if (!brush.active) return
  brush.active = false
  if (brush.moved) {
    const t0 = timeForX(Math.min(brush.x0, brush.x1))
    const t1 = timeForX(Math.max(brush.x0, brush.x1))
    if (t1 - t0 > 1000) {
      zoom.value = [t0, t1]
      drawStatic()
    }
    draw()
    return
  }
  // click -> open session, jump to nearest event by time
  const rect = canvas.value.getBoundingClientRect()
  const s = laneAt(e.clientY - rect.top)
  draw() // clear the (zero-width) brush overlay
  if (!s) return
  const t = timeForX(brush.x0)
  const evs = events.getEvents(s.sessionId)
  let best = null
  let bestD = Infinity
  for (const ev of evs) {
    if (ev.ts == null) continue
    const d = Math.abs(ev.ts - t)
    if (d < bestD) {
      bestD = d
      best = ev
    }
  }
  if (best) ws.requestScroll(s.sessionId, best.id)
  else ws.openSession(s.sessionId)
  emit('close')
}
function onLeave() {
  tooltip.value.show = false
}
function resetZoom() {
  zoom.value = null
  drawStatic()
  draw()
}

let ro
onMounted(async () => {
  await nextTick()
  resize()
  ro = new ResizeObserver(resize)
  if (wrap.value) ro.observe(wrap.value)
  window.addEventListener('mousemove', onDrag)
  window.addEventListener('mouseup', onUp)
})
onBeforeUnmount(() => {
  ro && ro.disconnect()
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', onUp)
})
// Rebuild the cached heatmap on data/zoom/time/theme/flag changes. Deep so that
// recolouring an existing flag (no count change) still redraws its tick.
watch([lanes, () => ui.timezone, () => ui.theme, () => flags.flags], () => nextTick(resize), {
  deep: true,
})
</script>

<template>
  <div
    :class="modal ? 'fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-8' : ''"
    @click.self="modal && emit('close')"
  >
    <div
      class="rounded-lg border border-border bg-surface"
      :class="modal ? 'max-h-[85vh] w-[90vw] max-w-5xl overflow-hidden' : ''"
    >
      <div class="flex items-center justify-between border-b border-border px-3 py-2">
        <span class="text-sm font-medium text-fg">Global activity timeline · {{ lanes.length }} sessions</span>
        <div class="flex items-center gap-2 text-xs">
          <button v-if="zoom" class="rounded border border-border px-2 py-0.5 text-fg hover:bg-surface2" @click="resetZoom">
            Reset zoom
          </button>
          <span class="text-muted">drag to zoom · click a lane to open</span>
          <button v-if="modal" class="rounded px-2 py-0.5 text-fg hover:bg-surface2" @click="emit('close')">
            <Icon name="close" :size="13" />
          </button>
        </div>
      </div>
      <div ref="wrap" class="relative overflow-auto bg-bg" :class="modal ? 'max-h-[75vh]' : 'max-h-64'">
        <canvas
          ref="canvas"
          class="block cursor-crosshair"
          @mousedown="onDown"
          @mousemove="onHover"
          @mouseleave="onLeave"
        />
        <div
          v-if="tooltip.show"
          class="pointer-events-none absolute z-10 whitespace-nowrap rounded border border-border bg-surface2 px-2 py-1 text-[11px] text-fg shadow"
          :style="{ left: tooltip.x + 'px', top: tooltip.y + 'px' }"
        >{{ tooltip.text }}</div>
      </div>
    </div>
  </div>
</template>
