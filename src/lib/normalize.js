// Pure, framework-free normalization of agent session logs (Claude Code and Codex CLI)
// into timeline events.
// Imported by the parser web worker (and usable standalone for verification).

import { EVENT_TYPES, SESSION_KIND, AGENT_TOOL_NAMES } from './constants.js'

// ---------------------------------------------------------------------------
// File-kind detection
// ---------------------------------------------------------------------------

// Record `type` values used by Codex CLI rollout (session) files.
const CODEX_RECORD_TYPES = new Set(['session_meta', 'response_item', 'event_msg', 'turn_context'])

// Inspect the first few parsed records to decide what kind of file this is.
export function detectFileKind(records) {
  for (const r of records) {
    if (!r || typeof r !== 'object') continue
    // Codex rollout session: typed records wrapping a `payload`.
    if (typeof r.type === 'string' && r.payload && CODEX_RECORD_TYPES.has(r.type)) return 'codex'
    // Codex command history: { session_id, ts(epoch-seconds), text }
    if (typeof r.text === 'string' && typeof r.session_id === 'string' && typeof r.ts === 'number')
      return 'codex-history'
    // history.jsonl records: { display, timestamp(epoch-ms int), project, sessionId }
    if (typeof r.display === 'string' && typeof r.timestamp === 'number') return 'history'
    // transcript records carry a `type` and usually a `message`
    if (typeof r.type === 'string') return 'transcript'
  }
  return 'transcript'
}

// ---------------------------------------------------------------------------
// Content classification
// ---------------------------------------------------------------------------

// Extract plain text from a tool_result.content (string | list of text blocks).
function toolResultToText(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
      .join('\n')
  }
  return ''
}

const SLASH_CMD_RE = /<command-(?:name|message)>/

// True when a `user` record's content is a genuine human prompt (not a tool result).
function isRealPrompt(content) {
  if (typeof content === 'string') return true
  if (Array.isArray(content)) {
    const hasToolResult = content.some((b) => b && b.type === 'tool_result')
    if (hasToolResult) return false
    return content.some((b) => b && b.type === 'text')
  }
  return false
}

function promptText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text || '')
      .join('\n')
  }
  return ''
}

// ---------------------------------------------------------------------------
// Tool-result map: tool_use_id -> { text, isError }
// ---------------------------------------------------------------------------

function buildToolResultMap(records) {
  const map = new Map()
  for (const r of records) {
    const msg = r && r.message
    if (!msg || msg.role !== 'user' || !Array.isArray(msg.content)) continue
    for (const b of msg.content) {
      if (b && b.type === 'tool_result' && b.tool_use_id) {
        map.set(b.tool_use_id, {
          text: toolResultToText(b.content),
          isError: !!b.is_error,
        })
      }
    }
  }
  return map
}

// ---------------------------------------------------------------------------
// Record -> events
// ---------------------------------------------------------------------------

// Convert a single transcript record into zero-or-more timeline events.
function recordToEvents(record, index, toolResultMap, sessionId) {
  const events = []
  const tsISO = record.timestamp || null
  const ts = tsISO ? Date.parse(tsISO) : null
  const base = {
    sessionId,
    tsISO,
    ts,
    uuid: record.uuid,
    parentUuid: record.parentUuid ?? null,
    rawIndex: index,
    isSidechain: !!record.isSidechain,
  }
  // Event ids combine the sessionId with the record's file index — NOT record.uuid,
  // which can be missing or duplicated in concatenated/resumed transcripts. The
  // sessionId prefix keeps ids unique ACROSS sessions too (the supertimeline renders
  // every session at once), and the index keeps them unique within a session. Ids
  // are the key for the virtualizer, flags, translation and search, so they must be
  // globally unique. (Matches the codex/history normalizers' session-scoped ids.)
  const rid = `${sessionId}:${index}`

  const msg = record.message
  const type = record.type

  if (type === 'user') {
    const content = msg && msg.content
    if (isRealPrompt(content)) {
      const text = promptText(content)
      events.push({
        ...base,
        id: `${rid}#p`,
        type: EVENT_TYPES.PROMPT,
        role: 'user',
        text,
        isSlashCommand: SLASH_CMD_RE.test(text),
      })
    }
    // tool_result-bearing user records produce no standalone events; they are
    // folded into the matching tool event via toolResultMap.
    return events
  }

  if (type === 'assistant' && msg && Array.isArray(msg.content)) {
    const model = msg.model || null
    msg.content.forEach((block, bi) => {
      if (!block || typeof block !== 'object') return
      if (block.type === 'text') {
        events.push({
          ...base,
          id: `${rid}#t${bi}`,
          type: EVENT_TYPES.RESPONSE,
          role: 'assistant',
          model,
          text: block.text || '',
        })
      } else if (block.type === 'thinking') {
        events.push({
          ...base,
          id: `${rid}#k${bi}`,
          type: EVENT_TYPES.THINKING,
          role: 'assistant',
          model,
          text: block.thinking || '',
        })
      } else if (block.type === 'tool_use') {
        const result = toolResultMap.get(block.id) || null
        const inputText = safeStringify(block.input)
        // Sub-agent invocations (Task / Agent) are their own first-class event
        // type so the UI can collapse / search / color them separately and
        // render them left-justified (they're the "start of a sub-agent loop",
        // shaped like a user prompt). Everything else stays generic TOOL.
        const isSubAgent = AGENT_TOOL_NAMES.has(block.name)
        events.push({
          ...base,
          id: `${rid}#u${bi}`,
          type: isSubAgent ? EVENT_TYPES.AGENT : EVENT_TYPES.TOOL,
          role: 'assistant',
          model,
          toolName: block.name || 'tool',
          toolUseId: block.id,
          toolInput: block.input,
          toolInputText: inputText,
          toolResultText: result ? result.text : '',
          isError: result ? result.isError : false,
          // For Agent calls, surface the sub-agent type if present.
          agentType:
            isSubAgent && block.input
              ? block.input.subagent_type || block.input.description || null
              : null,
          // searchable text combines input + result
          text: inputText + (result ? '\n' + result.text : ''),
        })
      }
    })
    return events
  }

  if (type === 'system') {
    events.push({
      ...base,
      id: `${rid}#s`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: record.subtype || null,
      text: typeof record.content === 'string' ? record.content : record.subtype || 'system event',
    })
    return events
  }

  // v2.x top-level record types. Each becomes a SYSTEM event so analysts can see
  // session-state transitions and forensically relevant signals (permission mode
  // changes, attachments, background queue operations, etc.) instead of having
  // them dropped on the floor.
  if (type === 'attachment') {
    events.push({
      ...base,
      id: `${rid}#att`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'attachment',
      text: attachmentText(record.attachment),
    })
    return events
  }
  if (type === 'mode') {
    events.push({
      ...base,
      id: `${rid}#mode`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'mode',
      // Field name not yet observed in captured logs; the catch-all dump in the
      // text shows whatever the harness actually sent if `mode` is missing.
      text: `mode → ${record.mode ?? safeStringify(record)}`,
    })
    return events
  }
  if (type === 'permission-mode') {
    events.push({
      ...base,
      id: `${rid}#pm`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'permission-mode',
      text: `permission mode → ${record.permissionMode}`,
    })
    return events
  }
  if (type === 'agent-setting') {
    events.push({
      ...base,
      id: `${rid}#as`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'agent-setting',
      // Field name not yet observed in captured logs; fall back to a full dump.
      text: `agent → ${record.agentSetting ?? safeStringify(record)}`,
    })
    return events
  }
  if (type === 'last-prompt') {
    const lp = typeof record.lastPrompt === 'string' ? record.lastPrompt : ''
    events.push({
      ...base,
      id: `${rid}#lp`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'last-prompt',
      text: `last prompt: ${lp.slice(0, 200)}${lp.length > 200 ? '…' : ''}${record.leafUuid ? `\nleafUuid=${record.leafUuid}` : ''}`,
    })
    return events
  }
  if (type === 'queue-operation') {
    const content = typeof record.content === 'string' ? record.content : safeStringify(record.content)
    events.push({
      ...base,
      id: `${rid}#qo`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'queue-operation',
      text: `${record.operation || 'operation'}${content ? '\n' + content : ''}`,
    })
    return events
  }
  if (type === 'file-history-snapshot') {
    const snap = record.snapshot || {}
    const backupCount = snap.trackedFileBackups ? Object.keys(snap.trackedFileBackups).length : 0
    events.push({
      ...base,
      id: `${rid}#fhs`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: 'file-history-snapshot',
      text: `messageId=${record.messageId || '?'} backups=${backupCount}${record.isSnapshotUpdate ? ' (update)' : ''}`,
    })
    return events
  }

  // Catch-all: any other top-level record type still becomes a SYSTEM event so
  // nothing is silently dropped. Forensic-tool principle: report what's there.
  if (typeof type === 'string' && type) {
    events.push({
      ...base,
      id: `${rid}#sys`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: type,
      text: catchAllText(record),
    })
  }
  return events
}

// Envelope fields shared across most transcript records — excluded from the
// catch-all payload dump so the rendered text shows only the type-specific data.
const ENVELOPE_KEYS = new Set([
  'type', 'sessionId', 'uuid', 'parentUuid', 'timestamp', 'isSidechain',
  'sessionKind', 'userType', 'entrypoint', 'cwd', 'version', 'gitBranch',
  'requestId', 'agentId', 'promptId', 'leafUuid', 'slug',
  '_idx', '__asfMeta',
])

function catchAllText(record) {
  const payload = {}
  for (const k of Object.keys(record)) {
    if (!ENVELOPE_KEYS.has(k)) payload[k] = record[k]
  }
  return Object.keys(payload).length ? safeStringify(payload) : record.type
}

// Render a meaningful one-line summary of an attachment payload. attachment.type
// drives the shape. Shapes confirmed against real Claude Code v2.x captures
// (`~/.claude/projects/.../subagents/agent-*.jsonl` and main transcripts):
//
//   deferred_tools_delta  — { addedNames, removedNames, readdedNames, ... }
//   agent_listing_delta   — { addedTypes, removedTypes, isInitial, ... }
//   skill_listing         — { names, skillCount, isInitial, content }
//   file                  — { filename, displayPath, content: { file: {...} } }
//   task_reminder         — { content, itemCount }
//   auto_mode             — {} (presence-only marker)
//
// Anything not enumerated falls through to a compact JSON dump prefixed with
// the type name so the analyst still sees the payload.
function attachmentText(att) {
  if (!att || typeof att !== 'object') return 'attachment'
  const t = att.type || 'attachment'

  const namedList = (label, items) =>
    Array.isArray(items) && items.length ? `${label}: ${items.join(', ')}` : ''
  const join = (parts) => parts.filter(Boolean).join(' · ')

  if (t === 'deferred_tools_delta') {
    const parts = [
      namedList('added', att.addedNames),
      namedList('removed', att.removedNames),
      namedList('re-added', att.readdedNames),
    ]
    return joinType(t, join(parts))
  }
  if (t === 'agent_listing_delta') {
    const parts = [
      namedList('added', att.addedTypes),
      namedList('removed', att.removedTypes),
    ]
    if (att.isInitial) parts.unshift('initial listing')
    return joinType(t, join(parts))
  }
  if (t === 'skill_listing') {
    const count = typeof att.skillCount === 'number' ? att.skillCount : (Array.isArray(att.names) ? att.names.length : 0)
    const names = Array.isArray(att.names) ? att.names.join(', ') : ''
    const head = count ? `${count} skill${count === 1 ? '' : 's'}` : ''
    return joinType(t, [head, names].filter(Boolean).join(': '))
  }
  if (t === 'file') {
    const path = att.displayPath || att.filename || ''
    const inner = att.content && att.content.file
    // `.length` is UTF-16 code units, not bytes — call it "chars" so the count
    // isn't misread as a byte size for non-ASCII content.
    const size = inner && typeof inner.content === 'string' ? inner.content.length : null
    const suffix = size != null ? ` (${size} chars)` : ''
    return joinType(t, path ? `${path}${suffix}` : '')
  }
  if (t === 'task_reminder') {
    const n = typeof att.itemCount === 'number' ? att.itemCount : 0
    return joinType(t, n ? `${n} item${n === 1 ? '' : 's'}` : 'empty')
  }
  if (t === 'auto_mode') return t

  // Unknown shape: prefix with the type name and dump remaining fields.
  const rest = {}
  for (const k of Object.keys(att)) if (k !== 'type') rest[k] = att[k]
  return Object.keys(rest).length ? `${t} ${safeStringify(rest)}` : t
}

function joinType(t, body) {
  return body ? `${t} — ${body}` : t
}

function safeStringify(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

// ---------------------------------------------------------------------------
// Sub-agent thread grouping & correlation
// ---------------------------------------------------------------------------

// Group sidechain records into one thread per sub-agent run, then normalize
// each into its own ordered sub-timeline.
//
// Two grouping strategies, chosen per-record:
//   1. v2.x: every record from an `agent-<id>.jsonl` sidecar carries an `agentId`
//      field set by Claude Code (verified against real captures). When present,
//      group by `agentId` — that's the file-native unit of a thread. This is
//      robust to `parentUuid` chain breaks introduced by compaction
//      (`type:'system' subtype:'compact_boundary'` records appear with
//      `parentUuid:null` mid-thread, which would have split the thread under a
//      parentUuid-walk).
//   2. Legacy: pre-sidecar transcripts inlined sidechain records in the main
//      `.jsonl` with no `agentId`. For those, walk `parentUuid` chains
//      (depth-first, file-order siblings) the same way the original parser did.
function buildThreads(sidechainRecords, toolResultMap) {
  if (!sidechainRecords.length) return []

  // Split records: those carrying agentId belong to v2.x sidecar groups;
  // the rest fall into the legacy parentUuid walker.
  const byAgentId = new Map()
  const legacyRecords = []
  for (const r of sidechainRecords) {
    if (typeof r.agentId === 'string' && r.agentId) {
      if (!byAgentId.has(r.agentId)) byAgentId.set(r.agentId, [])
      byAgentId.get(r.agentId).push(r)
    } else {
      legacyRecords.push(r)
    }
  }

  const threads = []

  for (const [agentId, recs] of byAgentId) {
    // File order within a sidecar IS chronological — preserve it.
    recs.sort((a, b) => a._idx - b._idx)
    threads.push(makeThread(recs, agentId, toolResultMap))
  }

  if (legacyRecords.length) threads.push(...buildLegacyThreads(legacyRecords, toolResultMap))

  return threads
}

// Construct a thread object from an ordered set of sidechain records.
// Pulls the v2.x worker-stamped `__asfMeta` (toolUseId / agentType / description)
// for downstream correlation; legacy threads carry no meta.
function makeThread(ordered, threadId, toolResultMap) {
  const events = []
  ordered.forEach((rec) => {
    recordToEvents(rec, rec._idx, toolResultMap, rec.sessionId).forEach((e) => events.push(e))
  })
  // Stamp the thread's native id on every child event. This is the ONE piece of
  // identity the flattened event stream would otherwise lose: agentId (v2.x) /
  // root uuid (legacy) is the only key stable across independent parses, so the
  // merge engine relies on it to (a) dedup a re-dropped sidecar and (b) regroup
  // a session's children back into threads without the raw records. ~17 bytes
  // per child; the analysis itself never reads it.
  for (const e of events) e.threadId = threadId
  const rootPrompt = events.find((e) => e.type === EVENT_TYPES.PROMPT)
  // Any record from the same sidecar carries the same __asfMeta; the first
  // populated one is authoritative.
  const meta = ordered.find((r) => r.__asfMeta)?.__asfMeta || null
  // First record's agentId becomes the canonical id for this thread group
  // (every record in a sidecar carries the same agentId, by construction).
  const agentId = ordered.find((r) => r.agentId)?.agentId || null
  return {
    id: threadId,
    rootPromptText: rootPrompt ? rootPrompt.text : '',
    toolUseId: meta ? meta.toolUseId : null,
    agentType: meta ? meta.agentType : null,
    description: meta ? meta.description : null,
    agentId,
    events,
    // Raw records — preserved so the orphan-synthesis path can read
    // `compactMetadata` and other fields the normalize step strips.
    rawRecords: ordered,
  }
}

// Legacy thread grouper (parentUuid walk). Only used when records lack agentId.
function buildLegacyThreads(sidechainRecords, toolResultMap) {
  const byUuid = new Map()
  for (const r of sidechainRecords) if (r.uuid) byUuid.set(r.uuid, r)
  const roots = sidechainRecords.filter((r) => !r.parentUuid || !byUuid.has(r.parentUuid))
  const children = new Map()
  for (const r of sidechainRecords) {
    if (r.parentUuid && byUuid.has(r.parentUuid)) {
      if (!children.has(r.parentUuid)) children.set(r.parentUuid, [])
      children.get(r.parentUuid).push(r)
    }
  }
  const threads = []
  for (const root of roots) {
    const ordered = []
    const stack = [root]
    const seen = new Set()
    while (stack.length) {
      const node = stack.shift()
      if (!node || seen.has(node.uuid)) continue
      seen.add(node.uuid)
      ordered.push(node)
      const kids = (children.get(node.uuid) || []).slice().sort((a, b) => a._idx - b._idx)
      stack.unshift(...kids)
    }
    threads.push(makeThread(ordered, root.uuid, toolResultMap))
  }
  return threads
}

// Correlate sidechain threads to the Task/Agent tool events that spawned them.
// Each matched task receives `_threadEvents` (events array, consumed by the
// flattening step) and `_threadMeta` (the matched thread's metadata, used to
// promote agentType onto the parent chip when the tool_use input didn't inline
// subagent_type but the agent-*.meta.json sidecar did). Internal fields —
// stripped by flattenThreads before events ship to the store.
function correlateThreads(agentEvents, threads) {
  const remaining = new Set(threads)
  const bind = (agent, th) => {
    agent._threadEvents = th.events
    agent._threadMeta = {
      agentType: th.agentType || null,
      description: th.description || null,
    }
    remaining.delete(th)
  }
  // Find the first still-unbound thread in `list` (preserves the original
  // "first match in thread order wins" semantics on the unexpected key collision).
  const bindFirst = (agent, list) => {
    if (!list) return
    for (const th of list) {
      if (remaining.has(th)) {
        bind(agent, th)
        return
      }
    }
  }
  // Index threads by candidate key so each pass is O(agents + threads) instead of a
  // nested scan. The quadratic shape bit sessions with many Agent calls whose
  // sidecars carry no toolUseId AND whose prompts don't match: nothing bound, so the
  // old inner loops ran in full on every (re-)correlation, including each merge.
  const index = (items, keyOf) => {
    const m = new Map()
    for (const it of items) {
      const k = keyOf(it)
      if (!k) continue
      let list = m.get(k)
      if (!list) m.set(k, (list = []))
      list.push(it)
    }
    return m
  }

  // Primary: deterministic match by toolUseId (stamped onto v2.x sidecar records
  // by the worker from the agent-*.meta.json file, when the meta carries one —
  // many real meta files only carry agentType, falling to the prompt match).
  // toolUseId is a Claude API UUID; collisions across a single session are not
  // expected. If two agents ever shared a toolUseId the first-bound wins, which
  // is order-dependent but harmless (the duplicate would have to be a Claude
  // platform bug, not analyst input).
  const threadsByToolUseId = index(threads, (th) => th.toolUseId || null)
  for (const agent of agentEvents) {
    if (!agent.toolUseId) continue
    bindFirst(agent, threadsByToolUseId.get(agent.toolUseId))
  }

  // Legacy: exact prompt match (Claude Code transcripts before sidecars existed
  // had the sub-agent root prompt equal to the parent Task tool_use input prompt).
  // Index only the threads still unbound after the primary pass.
  const threadsByPrompt = index(remaining, (th) => (th.rootPromptText ? th.rootPromptText.trim() : ''))
  for (const agent of agentEvents) {
    if (agent._threadEvents) continue
    const wanted = (agent.toolInput && (agent.toolInput.prompt || agent.toolInput.description)) || ''
    const key = wanted.trim()
    if (!key) continue
    bindFirst(agent, threadsByPrompt.get(key))
  }

  // Last-resort: assign leftover threads to unmatched agents in file order.
  // Kept for resilience on malformed/partial logs; in practice rarely fires.
  const leftoverAgents = agentEvents.filter((t) => !t._threadEvents)
  const leftoverThreads = [...remaining]
  for (let i = 0; i < leftoverAgents.length && i < leftoverThreads.length; i++) {
    bind(leftoverAgents[i], leftoverThreads[i])
  }

  return remaining // unattached threads
}

// ---------------------------------------------------------------------------
// Session normalization
// ---------------------------------------------------------------------------

// Normalize all records belonging to one transcript session into events + meta.
export function normalizeTranscriptSession(sessionId, records) {
  // Stamp original order for stable sorting.
  records.forEach((r, i) => {
    if (r._idx === undefined) r._idx = i
  })

  const toolResultMap = buildToolResultMap(records)
  const main = records.filter((r) => !r.isSidechain)
  const side = records.filter((r) => r.isSidechain)

  const mainEvents = []
  main.forEach((rec) => {
    recordToEvents(rec, rec._idx, toolResultMap, sessionId).forEach((e) => mainEvents.push(e))
  })

  const threads = buildThreads(side, toolResultMap)

  // Record-derived identity fields (cannot be reconstructed from events alone).
  const sample = records.find((r) => r.slug || r.cwd || r.project) || records[0] || {}
  const metaIdentity = {
    slug: sample.slug || null,
    project: sample.cwd || sample.project || null,
    gitBranch: sample.gitBranch || null,
    version: sample.version || null,
  }

  const result = composeTranscript(sessionId, mainEvents, threads, {
    metaIdentity,
    recordCount: records.length,
    // Record-level: only true when NO main (non-sidechain) file was loaded at all.
    // A main file that happens to emit zero standalone events (e.g. only
    // tool_result-bearing user records) is still "present" — distinct from the
    // event-level approximation, which can't tell those apart.
    mainFileMissing: main.length === 0 && side.length > 0,
  })

  // Preserve tool_results whose tool_use isn't in THIS bucket. Normally every
  // result pairs with a tool_use here and is folded into that event. But a
  // compaction snapshot can record a tool_use in a sub-agent sidecar while its
  // result lives in the main file (or vice versa); parsed in separate ingests,
  // the use and result land in different buckets and the result would be silently
  // dropped. Stash the unconsumed ones on meta so a later merge can pair them
  // (merge.js#backfillResults). Empty for a self-contained session — no overhead.
  const unpaired = unpairedResults(toolResultMap, result.events)
  if (Object.keys(unpaired).length) result.meta.unpairedResults = unpaired
  return result
}

// tool_use_ids that have a result in the map but no consuming tool/agent event in
// this session (their tool_use lives in a different file/bucket).
function unpairedResults(toolResultMap, events) {
  const consumed = new Set()
  for (const e of events) if (e.toolUseId) consumed.add(e.toolUseId)
  const out = {}
  for (const [id, r] of toolResultMap) if (!consumed.has(id)) out[id] = { text: r.text, isError: r.isError }
  return out
}

// Correlate sub-agent threads to their parent Agent calls, synthesize orphans
// for the unmatched, splice everything into one flat event stream, and derive
// meta. This is the shared core of transcript assembly: `normalizeTranscriptSession`
// feeds it freshly-parsed records, and the merge engine (src/lib/merge.js) feeds
// it the decomposed union of an existing session and newly-dropped logs. Keeping
// it in one place is what lets "add more logs later" produce byte-identical
// structure to a single combined ingest.
//
//   mainEvents  — top-level (non-sidechain) events, real Agent parents included,
//                 in their natural file/merge order. NO synthesized orphans.
//   threads     — thread objects (from buildThreads or reconstructed by decompose);
//                 each carries `events` (its children) + correlation keys.
//   opts        — { metaIdentity, recordCount } record-derived meta the event
//                 stream can't recover; preserved verbatim across merges.
export function composeTranscript(sessionId, mainEvents, threads, { metaIdentity = {}, recordCount = 0, mainFileMissing } = {}) {
  const agentEvents = mainEvents.filter((e) => e.type === EVENT_TYPES.AGENT && !e.isOrphan)
  const unattached = correlateThreads(agentEvents, threads)
  // Promote sidecar metadata onto the parent tool event so the UI can render
  // it even when tool_use.input didn't inline subagent_type. Runs AFTER
  // correlateThreads because real-world meta files often lack toolUseId — the
  // binding gets discovered by prompt match or last-resort pairing.
  for (const agent of agentEvents) {
    const tm = agent._threadMeta
    if (!tm) continue
    if (!agent.agentType && tm.agentType) agent.agentType = tm.agentType
    if (!agent.agentDescription && tm.description) agent.agentDescription = tm.description
  }
  // Tally before flattenThreads (which strips internal fields).
  const unattachedAgents = agentEvents.filter((t) => !t._threadEvents).length

  // Forensic-completeness: sub-agent transcripts that didn't correlate to a
  // parent Agent call (auto-compaction snapshots that have no parent, or
  // sidecars whose parent transcript wasn't loaded) get synthesized into
  // visible top-level Agent events with `isOrphan: true` instead of being
  // dropped on the floor. Each synthetic event carries its own children via
  // _threadEvents so flattenThreads splices them just like a real Agent.
  const orphanEvents = []
  for (const thread of unattached) {
    const synth = synthesizeOrphanAgent(thread, sessionId)
    synth._threadEvents = thread.events
    orphanEvents.push(synth)
  }

  // Insert synthetic orphans into the main timeline at their chronological
  // position so the analyst sees WHEN each compaction / orphan transcript
  // actually happened, rather than collected at the end. Preserves the
  // relative order of mainEvents (which carry file-order rawIndex as their
  // natural sort).
  const eventsWithOrphans = insertOrphansChronologically(mainEvents, orphanEvents)
  const allAgentParents = [...agentEvents, ...orphanEvents]

  // Flatten matched threads (real + orphan) into the events list: each thread's
  // events are spliced in immediately after their parent (real or synthetic),
  // stamped with parentEventId so the renderer can indent them and gate
  // visibility on the parent's collapse state. This is the single source of
  // truth — search, flag-nav, minimap, activity timeline all see thread
  // events as first-class.
  const events = flattenThreads(allAgentParents, eventsWithOrphans)

  const meta = {
    sessionId,
    kind: SESSION_KIND.TRANSCRIPT,
    slug: metaIdentity.slug || null,
    project: metaIdentity.project || null,
    gitBranch: metaIdentity.gitBranch || null,
    version: metaIdentity.version || null,
    recordCount,
    ...deriveMetaFromEvents(events),
  }
  meta.unattachedThreads = unattached.size
  meta.unattachedAgents = unattachedAgents
  // "No main transcript loaded" is about whether a main FILE was ingested, which
  // is a record-level fact the caller passes in (normalizeTranscriptSession knows
  // main.length; the merge engine ANDs both sides). Fall back to an event-level
  // approximation only when no caller signal is provided.
  meta.mainFileMissing =
    mainFileMissing !== undefined ? mainFileMissing : mainEvents.length === 0 && threads.length > 0
  return { sessionId, events, meta }
}

// Build a synthetic top-level Agent event representing an orphan sub-agent
// transcript. The event has no toolInput (it didn't come from a tool_use
// block) but carries enough metadata for EventBox to render an explanatory
// chip + banner, plus `_threadEvents` so flattenThreads can splice the
// transcript content as children.
function synthesizeOrphanAgent(thread, sessionId) {
  // Prefer values carried on the thread from a prior pass. During a merge the
  // thread is reconstructed from already-flattened events and has no rawRecords,
  // so classifyOrphan / extractCompactMetadata cannot re-derive these — the
  // decompose step copies the existing orphan's orphanReason / compactionContext
  // onto the thread so re-synthesis is lossless. `!== undefined` (not truthiness)
  // preserves a genuine `null` compactionContext without recomputing.
  const reason = thread.orphanReason || classifyOrphan(thread)
  const firstEvent = thread.events && thread.events[0]
  const ts = firstEvent ? firstEvent.ts : null
  const tsISO = firstEvent ? firstEvent.tsISO : null
  // rawIndex pulled from the first child so chronological tiebreaks (when ts
  // values are equal or null) still place the synthetic close to its events.
  const rawIndex = firstEvent ? firstEvent.rawIndex : Number.MAX_SAFE_INTEGER
  const compactionContext =
    thread.compactionContext !== undefined
      ? thread.compactionContext
      : reason === 'compaction'
        ? extractCompactMetadata(thread)
        : null
  const agentType =
    reason === 'compaction'
      ? thread.agentType || 'compaction snapshot'
      : thread.agentType || 'orphan'
  return {
    sessionId,
    id: `${sessionId}:orphan:${thread.id}`,
    type: EVENT_TYPES.AGENT,
    role: 'assistant',
    ts,
    tsISO,
    uuid: null,
    parentUuid: null,
    rawIndex,
    isSidechain: false,
    isOrphan: true,
    orphanReason: reason,
    toolName: 'Agent',
    // Carry the sidecar meta's toolUseId (when it had one) so that if the parent
    // transcript is added LATER, correlateThreads can de-orphan this thread by the
    // deterministic toolUseId key rather than falling back to prompt match.
    toolUseId: thread.toolUseId || null,
    toolInput: null,
    toolInputText: '',
    toolResultText: '',
    text: orphanSearchText(thread, reason),
    agentType,
    agentDescription: orphanContextSentence(reason, thread),
    agentId: thread.agentId || thread.id || null,
    threadChildCount: thread.events ? thread.events.length : 0,
    compactionContext,
  }
}

// Classify an orphan thread. Compaction snapshots are Claude Code's internal
// auto-summarization mechanism — they share the orphan code path but deserve
// specific labeling so analysts don't mistake them for user-spawned sub-agent
// runs. Detection: agentId prefix is `acompact-`, OR any record in the
// thread carries `subtype: 'compact_boundary'`.
function classifyOrphan(thread) {
  if (typeof thread.agentId === 'string' && /^acompact-/i.test(thread.agentId)) return 'compaction'
  const records = thread.rawRecords || []
  for (const r of records) {
    if (r && r.type === 'system' && r.subtype === 'compact_boundary') return 'compaction'
  }
  return 'orphan'
}

// Pull the forensically-meaningful fields from the compact_boundary record so
// the EventBox can render a structured summary in the orphan's body. Slim down
// the giant `preservedSegment` to just the boundary uuids; preTokens /
// durationMs / trigger are the key facts.
function extractCompactMetadata(thread) {
  const records = thread.rawRecords || []
  for (const r of records) {
    if (!r || r.type !== 'system' || r.subtype !== 'compact_boundary') continue
    const m = r.compactMetadata
    if (!m || typeof m !== 'object') continue
    const ps = m.preservedSegment || {}
    return {
      trigger: m.trigger || null,
      preTokens: typeof m.preTokens === 'number' ? m.preTokens : null,
      durationMs: typeof m.durationMs === 'number' ? m.durationMs : null,
      preservedSegment: {
        headUuid: ps.headUuid || null,
        anchorUuid: ps.anchorUuid || null,
        tailUuid: ps.tailUuid || null,
      },
    }
  }
  return null
}

function orphanContextSentence(reason, thread) {
  if (reason === 'compaction') {
    return (
      'Auto-compaction snapshot. Claude Code automatically summarizes long ' +
      'conversations when context grows large — this is internal session ' +
      'mechanism, not a user-spawned sub-agent run.'
    )
  }
  const aid = thread.agentId || thread.id || '(unknown)'
  return (
    `Orphan sub-agent transcript (agentId=${aid}). No matching parent Agent call ` +
    `was found in this session — the main transcript may be missing or the ` +
    `parent call lives in a different session.`
  )
}

// Searchable text for the synthetic event — concatenates the orphan label and
// the first child's text so an analyst searching for the orphan's content
// still finds the synthetic entry. Children remain individually searchable.
function orphanSearchText(thread, reason) {
  const head = reason === 'compaction' ? 'compaction snapshot' : 'orphan sub-agent transcript'
  const first = thread.events && thread.events[0]
  const sample = first && first.text ? first.text.slice(0, 200) : ''
  return `${head} agentId=${thread.agentId || thread.id || ''}\n${sample}`
}

// Linear-scan insertion that places each orphan event at its chronological
// position relative to mainEvents WITHOUT reordering mainEvents (their natural
// ordering is file-order via rawIndex, which is more reliable than ts in
// resumed/concatenated transcripts where ts can be slightly non-monotonic).
// Orphans with no ts (defensive — they should always have one) end up at the
// tail of the list.
function insertOrphansChronologically(mainEvents, orphans) {
  if (!orphans.length) return mainEvents
  const sorted = [...orphans].sort((a, b) => {
    const at = a.ts == null ? Infinity : a.ts
    const bt = b.ts == null ? Infinity : b.ts
    return at - bt
  })
  const out = []
  let oi = 0
  for (const e of mainEvents) {
    const et = e.ts == null ? Infinity : e.ts
    while (oi < sorted.length) {
      const ot = sorted[oi].ts == null ? Infinity : sorted[oi].ts
      if (ot < et) {
        out.push(sorted[oi++])
        continue
      }
      break
    }
    out.push(e)
  }
  while (oi < sorted.length) out.push(sorted[oi++])
  return out
}

// Splice each matched sub-agent thread into the main events list, after its
// parent. Thread events are stamped with parentEventId (the parent's id) and
// depth (currently always 1 — nested sub-agents would set this from
// parent.depth + 1; no current Claude Code feature produces them).
//
// Also stamps `threadChildCount` on each Agent/Task parent so the EventBox
// "Expand thread (N events)" label is a constant read instead of an O(events)
// scan over the per-session list on every reactive tick (the latter previously
// burned scroll perf on transcripts with many Agent calls).
//
// Mutates the parent events inside `mainEvents` in place (sets
// threadChildCount, deletes internal _threadEvents/_threadMeta). The caller
// (`normalizeTranscriptSession`) treats `mainEvents` as a local intermediate
// and never returns it directly, so the mutation is invisible outside this
// function. If a future caller wants to keep `mainEvents` distinct from the
// flattened result, copy parents before stamping.
function flattenThreads(agentEvents, mainEvents) {
  const threadByParent = new Map()
  for (const t of agentEvents) {
    const children = t._threadEvents
    if (children && children.length) threadByParent.set(t.id, children)
    t.threadChildCount = children ? children.length : 0
    // Internal fields — never leak them on the public event shape.
    delete t._threadEvents
    delete t._threadMeta
  }
  if (!threadByParent.size) return mainEvents

  const out = []
  for (const e of mainEvents) {
    out.push(e)
    const thread = threadByParent.get(e.id)
    if (!thread) continue
    const lastIdx = thread.length - 1
    for (let i = 0; i < thread.length; i++) {
      const child = thread[i]
      // `isLastInThread` lets EventBox clamp the bar's bottom overhang on the
      // final child of an expanded thread — without it the 8px overlay would
      // dangle past the row into a row that doesn't carry the bar.
      out.push({
        ...child,
        parentEventId: e.id,
        depth: 1,
        isLastInThread: i === lastIdx,
      })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Codex CLI normalization
// ---------------------------------------------------------------------------
//
// Codex rollout files differ structurally from Claude transcripts: each line is a
// typed envelope ({ timestamp, type, payload }). The genuine conversation lives in
// two parallel streams — we take user prompts from `event_msg.user_message` (clean,
// already stripped of injected AGENTS.md / environment context) and assistant text
// from `response_item` assistant messages (the canonical model output). Tools come
// from `response_item.function_call` paired with `function_call_output` by call_id,
// plus `web_search_call`. Reasoning is normally encrypted (no plaintext) so it only
// yields a thinking event when a summary/content text is actually present.

// Flatten a Codex message `content` array (input_text / output_text / text blocks).
function codexMessageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
    .filter(Boolean)
    .join('\n')
}

// function_call_output.output is usually a string blob; tolerate an object form.
function codexOutputToText(output) {
  if (output == null) return ''
  if (typeof output === 'string') return output
  if (typeof output === 'object') {
    if (typeof output.output === 'string') return output.output
    if (typeof output.text === 'string') return output.text
    return safeStringify(output)
  }
  return String(output)
}

// Human-readable input for a Codex tool call. exec_command/write_stdin get a
// command-first view; anything else falls back to pretty-printed arguments.
function codexCallInputText(name, args, rawArgs) {
  if (args && typeof args === 'object') {
    if (name === 'exec_command' && typeof args.cmd === 'string') {
      let t = args.cmd
      if (args.sandbox_permissions) {
        t += `\n# requested: ${args.sandbox_permissions}`
        if (args.justification) t += ` — ${args.justification}`
      }
      return t
    }
    if (name === 'write_stdin') {
      return `stdin → ${args.session_id || ''}\n${args.chars != null ? args.chars : ''}`
    }
    return safeStringify(args)
  }
  if (typeof rawArgs === 'string') return rawArgs
  return ''
}

// A shell tool result is an error when the captured exit code is non-zero.
function codexResultIsError(text) {
  if (!text) return false
  const m = /exited with code (\d+)/.exec(text)
  return m ? m[1] !== '0' : false
}

// Reasoning is usually encrypted; surface only any plaintext summary/content.
function codexReasoningText(payload) {
  const parts = []
  const collect = (v) => {
    if (typeof v === 'string') parts.push(v)
    else if (Array.isArray(v))
      v.forEach((b) => {
        if (typeof b === 'string') parts.push(b)
        else if (b && typeof b === 'object' && typeof b.text === 'string') parts.push(b.text)
      })
  }
  collect(payload.summary)
  collect(payload.content)
  return parts.filter(Boolean).join('\n').trim()
}

// Normalize a single Codex rollout session into timeline events + meta.
export function normalizeCodexSession(sessionId, records) {
  records.forEach((r, i) => {
    if (r._idx === undefined) r._idx = i
  })

  // Pre-index tool outputs by call_id so each function_call carries its result.
  const outMap = new Map()
  for (const r of records) {
    const p = r && r.payload
    if (r && r.type === 'response_item' && p && p.type === 'function_call_output' && p.call_id) {
      outMap.set(p.call_id, codexOutputToText(p.output))
    }
  }

  const events = []
  let currentModel = null
  const cx = {
    cwd: null,
    cliVersion: null,
    provider: null,
    originator: null,
    systemPrompt: null,
    userInstructions: null,
    sessionStart: null,
  }

  for (const r of records) {
    if (!r || typeof r !== 'object') continue
    const p = r.payload || {}
    const tsISO = r.timestamp || null
    const ts = tsISO ? Date.parse(tsISO) : null
    const uid = `${sessionId}:${r._idx}`
    const base = {
      sessionId,
      tsISO,
      ts: ts != null && !Number.isNaN(ts) ? ts : null,
      uuid: uid,
      parentUuid: null,
      rawIndex: r._idx,
      isSidechain: false,
    }

    if (r.type === 'session_meta') {
      cx.sessionStart = p.timestamp || tsISO
      cx.cwd = p.cwd || cx.cwd
      cx.cliVersion = p.cli_version || cx.cliVersion
      cx.provider = p.model_provider || cx.provider
      cx.originator = p.originator || cx.originator
      const bi = p.base_instructions
      cx.systemPrompt = (bi && (typeof bi === 'string' ? bi : bi.text)) || cx.systemPrompt
      events.push({
        ...base,
        id: `${uid}#meta`,
        type: EVENT_TYPES.SYSTEM,
        role: 'system',
        subtype: 'session_start',
        text: `Codex session start — provider=${p.model_provider || '?'} originator=${
          p.originator || '?'
        } cli=${p.cli_version || '?'} cwd=${p.cwd || '?'}`,
      })
      continue
    }

    if (r.type === 'turn_context') {
      if (p.model) currentModel = p.model
      if (!cx.cwd && p.cwd) cx.cwd = p.cwd
      if (!cx.userInstructions && p.user_instructions) cx.userInstructions = p.user_instructions
      continue
    }

    if (r.type === 'event_msg') {
      // Genuine user prompts (already stripped of injected system context).
      if (p.type === 'user_message' && typeof p.message === 'string' && p.message.trim()) {
        events.push({
          ...base,
          id: `${uid}#p`,
          type: EVENT_TYPES.PROMPT,
          role: 'user',
          text: p.message,
          isSlashCommand: SLASH_CMD_RE.test(p.message),
        })
      }
      // agent_message duplicates the assistant response_item; skip it.
      continue
    }

    if (r.type === 'response_item') {
      if (p.type === 'message') {
        // Assistant text is canonical; user/developer messages here are injected
        // context (AGENTS.md, environment, permissions) — captured in meta, not shown.
        if (p.role === 'assistant') {
          const text = codexMessageText(p.content)
          if (text) {
            events.push({
              ...base,
              id: `${uid}#r`,
              type: EVENT_TYPES.RESPONSE,
              role: 'assistant',
              model: currentModel,
              text,
            })
          }
        }
        continue
      }

      if (p.type === 'function_call') {
        let args = null
        try {
          args = p.arguments ? JSON.parse(p.arguments) : null
        } catch {
          args = p.arguments
        }
        const inputText = codexCallInputText(p.name, args, p.arguments)
        const resultText = outMap.get(p.call_id) || ''
        events.push({
          ...base,
          id: `${uid}#u`,
          type: EVENT_TYPES.TOOL,
          role: 'assistant',
          model: currentModel,
          toolName: p.name || 'tool',
          toolUseId: p.call_id || null,
          toolInput: args,
          toolInputText: inputText,
          toolResultText: resultText,
          isError: codexResultIsError(resultText),
          agentType: null,
          text: inputText + (resultText ? '\n' + resultText : ''),
        })
        continue
      }

      if (p.type === 'web_search_call') {
        const action = p.action || {}
        const queries = Array.isArray(action.queries)
          ? action.queries
          : action.query
            ? [action.query]
            : []
        const inputText = queries.join('\n')
        events.push({
          ...base,
          id: `${uid}#w`,
          type: EVENT_TYPES.TOOL,
          role: 'assistant',
          model: currentModel,
          toolName: 'web_search',
          toolUseId: p.id || null,
          toolInput: action,
          toolInputText: inputText || '(web search)',
          toolResultText: `status: ${p.status || 'unknown'}`,
          isError: p.status === 'failed',
          agentType: null,
          text: inputText,
        })
        continue
      }

      if (p.type === 'reasoning') {
        const text = codexReasoningText(p)
        if (text) {
          events.push({
            ...base,
            id: `${uid}#k`,
            type: EVENT_TYPES.THINKING,
            role: 'assistant',
            model: currentModel,
            text,
          })
        }
        continue
      }
    }
  }

  const meta = computeMeta(sessionId, records, events, SESSION_KIND.CODEX)
  meta.project = cx.cwd || meta.project
  meta.version = cx.cliVersion || meta.version
  meta.provider = cx.provider || null
  meta.originator = cx.originator || null
  meta.systemPrompt = cx.systemPrompt || null
  meta.userInstructions = cx.userInstructions || null
  if (cx.sessionStart) {
    const st = Date.parse(cx.sessionStart)
    if (!Number.isNaN(st)) meta.startTs = meta.startTs == null ? st : Math.min(meta.startTs, st)
  }
  return { sessionId, events, meta }
}

// Normalize Codex command history ({ session_id, ts(epoch-seconds), text }).
export function normalizeCodexHistorySession(sessionId, records) {
  records.sort((a, b) => (a.ts || 0) - (b.ts || 0))
  const events = records.map((r, i) => {
    const ts = typeof r.ts === 'number' ? r.ts * 1000 : Date.parse(r.ts)
    return {
      id: `${sessionId}#ch${i}`,
      sessionId,
      type: EVENT_TYPES.PROMPT,
      role: 'user',
      ts: Number.isNaN(ts) ? null : ts,
      tsISO: Number.isNaN(ts) ? null : new Date(ts).toISOString(),
      text: r.text || '',
      isSlashCommand: SLASH_CMD_RE.test(r.text || ''),
      rawIndex: i,
    }
  })
  const meta = computeMeta(sessionId, records, events, SESSION_KIND.CODEX_HISTORY)
  return { sessionId, events, meta }
}

// Normalize history.jsonl records (already grouped by session) into prompt events.
export function normalizeHistorySession(sessionId, records) {
  records.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
  const events = records.map((r, i) => {
    const raw = typeof r.timestamp === 'number' ? r.timestamp : Date.parse(r.timestamp)
    const ts = Number.isNaN(raw) ? null : raw
    return {
      id: `${sessionId}#h${i}`,
      sessionId,
      type: EVENT_TYPES.PROMPT,
      role: 'user',
      ts,
      tsISO: ts != null ? new Date(ts).toISOString() : null,
      text: r.display || '',
      isSlashCommand: SLASH_CMD_RE.test(r.display || ''),
      project: r.project || null,
      rawIndex: i,
      hasPasted: r.pastedContents && Object.keys(r.pastedContents).length > 0,
    }
  })
  const meta = computeMeta(sessionId, records, events, SESSION_KIND.HISTORY)
  meta.project = records[0] && records[0].project
  return { sessionId, events, meta }
}

// Compute the event-derived part of a session's meta in a single pass. Exported
// so case-file migrations can rebuild stale derived fields without needing the
// original records (which aren't saved). Returns ONLY the derived fields —
// callers merge with record-derived fields (slug, project, kind, etc).
export function deriveMetaFromEvents(events) {
  const models = new Set()
  const toolHistogram = {}
  const perType = {}
  let minTs = Infinity
  let maxTs = -Infinity
  let firstPrompt = ''

  for (const e of events) {
    perType[e.type] = (perType[e.type] || 0) + 1
    if (e.model) models.add(e.model)
    if (e.type === EVENT_TYPES.TOOL && e.toolName) {
      toolHistogram[e.toolName] = (toolHistogram[e.toolName] || 0) + 1
    }
    if (e.ts != null && !Number.isNaN(e.ts)) {
      if (e.ts < minTs) minTs = e.ts
      if (e.ts > maxTs) maxTs = e.ts
    }
    if (!firstPrompt && e.type === EVENT_TYPES.PROMPT && e.text) {
      firstPrompt = e.text.slice(0, 200)
    }
  }

  return {
    models: [...models],
    toolHistogram,
    perType,
    eventCount: events.length,
    startTs: minTs === Infinity ? null : minTs,
    endTs: maxTs === -Infinity ? null : maxTs,
    firstPrompt,
  }
}

function computeMeta(sessionId, records, events, kind) {
  const derived = deriveMetaFromEvents(events)
  const sample = records.find((r) => r.slug || r.cwd || r.project) || records[0] || {}
  return {
    sessionId,
    kind,
    slug: sample.slug || null,
    project: sample.cwd || sample.project || null,
    gitBranch: sample.gitBranch || null,
    version: sample.version || null,
    recordCount: records.length,
    ...derived,
  }
}
