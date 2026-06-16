import { EVENT_TYPES } from './constants.js'

// Given an ordered event list and a threshold (minutes), return a new render list
// that interleaves `gap` divider items where consecutive timestamps jump by >=
// threshold. Gaps are intra-session activity/resume markers, not session splits.
export function withGapDividers(events, thresholdMin) {
  // Note: every render item must carry a stable `id` (used as the Vue list key and
  // the virtualizer's getItemKey) — including this no-gaps fast path.
  if (!thresholdMin || thresholdMin <= 0)
    return events.map((e) => ({ kind: 'event', id: e.id, event: e }))
  const thresholdMs = thresholdMin * 60_000
  const out = []
  let prevTs = null
  for (const e of events) {
    if (prevTs != null && e.ts != null && !Number.isNaN(e.ts) && e.ts - prevTs >= thresholdMs) {
      out.push({
        kind: 'gap',
        id: `gap-${e.id}`,
        type: EVENT_TYPES.GAP,
        fromTs: prevTs,
        toTs: e.ts,
        durationMs: e.ts - prevTs,
      })
    }
    out.push({ kind: 'event', id: e.id, event: e })
    if (e.ts != null && !Number.isNaN(e.ts)) prevTs = e.ts
  }
  return out
}

export function formatDuration(ms) {
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const parts = []
  if (d) parts.push(`${d}d`)
  if (h) parts.push(`${h}h`)
  if (m || (!d && !h)) parts.push(`${m}m`)
  return parts.join(' ')
}
