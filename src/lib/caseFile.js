import { CASE_SCHEMA_VERSION, AGENT_TOOL_NAMES } from './constants.js'
import { deriveMetaFromEvents } from './normalize.js'

// Cases at or above this serialized size are gzipped on download. Large
// transcripts compress dramatically (mostly repetitive text/JSON).
const GZIP_THRESHOLD_BYTES = 50_000_000

// Build a self-contained case file capturing the whole workspace so it can be
// restored without the original logs.
export function buildCaseFile({ sessions, eventsBySession, openTabs, superOpen, view, ui, flags, translation }) {
  return {
    schemaVersion: CASE_SCHEMA_VERSION,
    createdBy: 'asftriage',
    sessions: Object.values(sessions).map((meta) => ({
      meta,
      events: eventsBySession[meta.sessionId] || [],
    })),
    openTabs,
    superOpen,
    view,
    ui,
    flags,
    translation,
  }
}

// Serialize and trigger a download. Gzips (via CompressionStream) automatically
// for large cases — the JSON is stringified exactly once.
export async function downloadCaseFile(caseObj) {
  const json = JSON.stringify(caseObj)
  let blob
  let filename = `asftriage-case-${stamp()}.json`
  if (json.length >= GZIP_THRESHOLD_BYTES && typeof CompressionStream !== 'undefined') {
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))
    blob = await new Response(stream).blob()
    filename += '.gz'
  } else {
    blob = new Blob([json], { type: 'application/json' })
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  // Defer revoke: revoking synchronously after click() can cancel the download
  // of a large blob before the browser has started reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// Read a dropped/loaded case file (json or json.gz) into a validated case object.
// Throws if the file is not a compatible asftriage case (callers treat a throw as
// "not a case file" and fall back to normal log ingest).
export async function readCaseFile(file) {
  let text
  if (file.name.endsWith('.gz') && typeof DecompressionStream !== 'undefined') {
    const stream = file.stream().pipeThrough(new DecompressionStream('gzip'))
    text = await new Response(stream).text()
  } else {
    text = await file.text()
  }
  const data = JSON.parse(text)
  if (!data || typeof data !== 'object' || data.schemaVersion == null || !Array.isArray(data.sessions)) {
    throw new Error('Not an asftriage case file')
  }
  if (data.schemaVersion > CASE_SCHEMA_VERSION) {
    throw new Error(
      `Case file schema v${data.schemaVersion} is newer than this build supports (v${CASE_SCHEMA_VERSION}). Update asftriage to open it.`,
    )
  }
  // Each migration step is gated on the exact prior version it covers, not on
  // `< CASE_SCHEMA_VERSION`, so a malformed/zero schemaVersion can't silently
  // coerce through the migration chain. Chain v1 -> v2 -> v3 sequentially so a
  // single readCaseFile call carries an old case up through v3. There is
  // deliberately no v3 -> v4 step: v4 only ADDS optional event fields (threadId,
  // orphan toolUseId), which a pre-v4 case simply lacks — the merge engine's
  // decompose tolerates their absence, so no structural rewrite is required.
  if (data.schemaVersion === 1) migrateV1toV2(data)
  if (data.schemaVersion === 2) migrateV2toV3(data)
  // Idempotent normalization sweep that runs on every load regardless of the
  // recorded version. Heals stray `type:'tool' + toolName:'Agent'` events that
  // could land in a v3 case file through hand-edits, buggy preview builds, or
  // partial save/reload cycles — without it the version gate would treat the
  // corrupted file as fully clean.
  normalizeAgentTypes(data)
  return data
}

// v1 -> v2: sub-agent threads moved from event.thread (nested array) into the
// main events array as flattened events with parentEventId set. Also stamps
// `threadChildCount` on each parent that owned a thread, matching what the
// live ingest path does in normalize.js#flattenThreads — without this stamp,
// EventBox would show "No sub-agent transcript loaded for this call." even
// though the children are present in the flat array, leaving them unreachable
// from the UI on every reopened v1 case file.
//
// Recursive so a hypothetical depth-2+ legacy capture (no current Claude Code
// feature emits these but the data shape allows it) is fully linearized.
// Defensive: any non-array `e.thread` value is removed without recursion.
function migrateV1toV2(data) {
  for (const sess of data.sessions) {
    const evs = Array.isArray(sess.events) ? sess.events : []
    // Per-session `seen` set: prevents stack overflow on a cyclic / malformed
    // v1 case file where `e.thread` somewhere references back up the tree.
    // Case files are user-supplied artifacts so we must not trust the shape.
    sess.events = flattenLegacyThreads(evs, null, new Set())
  }
  data.schemaVersion = 2
}

// v2 -> v3: sub-agent invocations (Task/Agent tool_use) were promoted from
// `type: 'tool'` to their own `type: 'agent'`. Rewrites event.type AND refreshes
// the meta fields whose values depend on event types (toolHistogram, perType,
// models, eventCount, span, firstPrompt). Without the meta refresh, reopened v2
// case files would render with WRONG numbers everywhere: SessionPicker's
// "tool calls" + topTools chips would still include Agent/Task, the new
// "agent calls" line would never show (perType.agent missing), and the
// "transcript(s) unloaded" warning chip would silently never appear.
function migrateV2toV3(data) {
  for (const sess of data.sessions) {
    const evs = Array.isArray(sess.events) ? sess.events : []
    for (const e of evs) {
      if (e.type === 'tool' && e.toolName && AGENT_TOOL_NAMES.has(e.toolName)) {
        e.type = 'agent'
      }
    }
    refreshMeta(sess, evs)
  }
  data.schemaVersion = 3
}

// Unconditional sweep — runs after the version chain on every load. Idempotent.
// Catches v3 case files that somehow shipped with stray `type:'tool' + Agent
// toolName` events (hand-edited / preview-build artifacts) where the version
// gate alone would treat them as clean.
function normalizeAgentTypes(data) {
  for (const sess of data.sessions) {
    const evs = Array.isArray(sess.events) ? sess.events : []
    let rewrote = false
    for (const e of evs) {
      if (e.type === 'tool' && e.toolName && AGENT_TOOL_NAMES.has(e.toolName)) {
        e.type = 'agent'
        rewrote = true
      }
    }
    if (rewrote) refreshMeta(sess, evs)
  }
}

// Recompute event-derived meta fields in place. Preserves session-identity
// fields (sessionId, kind, slug, project, gitBranch, version, recordCount) and
// thread diagnostics that can be reconstructed (unattachedAgents = Agent events
// with no children). unattachedThreads is irrecoverable from a flat events
// array (orphan threads were never spliced in), so we keep the saved value if
// present and default to 0 otherwise.
function refreshMeta(sess, events) {
  if (!sess.meta || typeof sess.meta !== 'object') return
  const derived = deriveMetaFromEvents(events)
  Object.assign(sess.meta, derived)
  sess.meta.unattachedAgents = events.filter(
    (e) => e.type === 'agent' && (e.threadChildCount || 0) === 0,
  ).length
  if (sess.meta.unattachedThreads == null) sess.meta.unattachedThreads = 0
}

function flattenLegacyThreads(events, parentId, seen) {
  const out = []
  for (const e of events) {
    // Cycle guard. Without it, a corrupted v1 case file whose `e.thread`
    // references already-walked events would blow the stack.
    if (e && e.id != null) {
      if (seen.has(e.id)) continue
      seen.add(e.id)
    }
    const thread = Array.isArray(e.thread) ? e.thread : null
    // Drop any `.thread` field (array or stray non-array) so the saved shape
    // stops carrying both representations.
    if ('thread' in e) delete e.thread
    if (parentId != null) {
      e.parentEventId = parentId
      // Match flattenThreads in normalize.js: depth is always 1 for any nested
      // child. No UI consumer renders depth as an indent multiplier today, and
      // keeping migrated and live-ingested shapes identical is more valuable
      // than preserving the original nesting level (which is recoverable from
      // walking parentEventId chains if ever needed).
      e.depth = 1
    }
    out.push(e)
    if (!thread) continue
    // Stamp the parent's child count BEFORE recursing — this is the value
    // EventBox reads to decide whether to render the "Expand thread" button.
    // Direct children only (not transitive grandchildren), mirroring how the
    // live normalize path counts.
    e.threadChildCount = thread.length
    const kids = flattenLegacyThreads(thread, e.id, seen)
    // Stamp isLastInThread on the final spliced child so EventBox can clamp
    // the bar's bottom overhang there (matches live-ingest flattenThreads).
    if (kids.length) kids[kids.length - 1].isLastInThread = true
    for (const k of kids) out.push(k)
  }
  return out
}

function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}`
}
