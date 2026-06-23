// Event-level merge engine — integrates newly-dropped logs into an already-loaded
// session WITHOUT the original files or raw records, so a case worked on over days
// (save → reload → drop more logs) merges seamlessly.
//
// The whole approach rests on one fact established by reading normalize.js: a
// normalized event already carries every key a merge needs —
//   uuid / parentUuid   record identity + ordering spine
//   threadId            sub-agent thread identity (agentId / legacy root uuid),
//                       stamped by makeThread; the only key stable across parses
//   toolUseId, toolInput, agentType   parent-side sub-agent correlation keys
//   parentEventId, isOrphan, orphanReason, compactionContext   thread structure
// — so we decompose a session's flat events back into {mainEvents, threads},
// union them with the incoming session's, dedup, and feed the result through the
// SAME composeTranscript() the initial ingest uses. Output is structurally
// identical to a single combined ingest.
//
// Cases handled (all verified in tests/smoke.mjs):
//   • new sub-agent sidecar          → thread correlates to an existing parent
//   • duplicate sub-agent sidecar    → deduped by threadId (existing wins)
//   • orphan sidecar (no parent)     → re-synthesized as orphan Agent (stable id)
//   • duplicate orphan sidecar       → deduped by threadId
//   • new main transcript            → main events added, threads re-correlate
//   • duplicate / resumed main       → deduped by uuid+block, new tail appended
//   • de-orphan: main added later    → existing orphan threads bind to the new
//                                       real parents; orphan synth disappears
//   • new session                    → handled by the caller (plain register)

import { composeTranscript, deriveMetaFromEvents } from './normalize.js'
import { EVENT_TYPES, SESSION_KIND } from './constants.js'

// ---------------------------------------------------------------------------
// id namespacing
// ---------------------------------------------------------------------------

// Fresh event ids are `${sessionId}:${index}#suffix`; the positional `index`
// comes from the incoming parse's own bucket, so it can collide with an existing
// event's id even though they are different events. Namespace every incoming id
// (and the parentEventId references between them) with a per-merge generation
// token `${gen}~…` that fresh ids never contain. threadId / uuid are NOT touched
// — they are content identity and must stay equal across parses for dedup.
function namespaceEvents(events, gen) {
  const idMap = new Map()
  for (const e of events) idMap.set(e.id, `${gen}~${e.id}`)
  return events.map((e) => {
    const next = { ...e, id: idMap.get(e.id) }
    if (e.parentEventId != null && idMap.has(e.parentEventId)) {
      next.parentEventId = idMap.get(e.parentEventId)
    }
    return next
  })
}

// Pick a generation not already used in `events`, so repeated merges keep
// producing collision-free ids. Derived purely from current state → deterministic.
function nextGen(events) {
  let max = 0
  for (const e of events) {
    const m = /^(\d+)~/.exec(e.id)
    if (m) {
      const n = Number(m[1])
      if (n > max) max = n
    }
  }
  return max + 1
}

// ---------------------------------------------------------------------------
// dedup keys
// ---------------------------------------------------------------------------

// The id suffix (`#p`, `#t0`, `#u1`, `#s`, …) distinguishes the multiple events
// a single record can emit (a thinking + text + tool_use record shares one uuid),
// so the transcript dedup key is uuid+suffix, not uuid alone. Namespacing leaves
// the `#suffix` intact, so this is stable across parses.
function idSuffix(id) {
  if (!id) return '' // robustness for corrupted/legacy events with no id
  const h = id.indexOf('#')
  return h === -1 ? '' : id.slice(h)
}

// Transcript event identity for dedup. uuid+suffix when the source record carried
// a uuid; otherwise (v2.x system records: permission-mode / file-history-snapshot,
// which have no uuid) fall back to a content key so re-dropping the same main file
// doesn't double them.
function transcriptKey(e) {
  if (e.uuid) return `u:${e.uuid}${idSuffix(e.id)}`
  return `c:${e.type}|${e.subtype || ''}|${e.ts ?? ''}|${(e.text || '').slice(0, 160)}`
}

// Flat-kind identity (codex rollout / history / codex-history). Their uuids are
// synthesized from file position, so they shift on a resumed re-parse and can't be
// trusted — key on stable content instead (tool call_id when present, else text+ts).
function flatKey(e) {
  return `${e.type}|${e.toolUseId || ''}|${e.ts ?? ''}|${(e.text || '').slice(0, 200)}`
}

// Append `incoming` onto `existing`, deduping ONLY across the two sides — never
// within `incoming` itself — using multiplicity. The final count for a dedup key
// is max(existingCount, incomingCount): every existing event is kept (ids/order
// preserved), and incoming tops a key up only when it carries MORE occurrences
// than existing already has.
//
// This is what makes the result match a single combined ingest exactly. uuid+block
// keys are unique per (record, block), so for real conversation events this is a
// plain cross-parse dedup. The subtlety is uuid-LESS records (v2.x permission-mode /
// file-history-snapshot, codex/history rows): two genuinely distinct ones can share
// a content key, and a combined ingest keeps both. A naive "skip if seen" would let
// the incoming batch dedup against ITSELF and silently destroy a distinct forensic
// event — multiplicity prevents that while still collapsing a true re-drop (where
// existingCount already covers incomingCount).
function unionByKey(existing, incoming, keyFn) {
  const existingCount = new Map()
  for (const e of existing) {
    const k = keyFn(e)
    existingCount.set(k, (existingCount.get(k) || 0) + 1)
  }
  const incomingCount = new Map()
  for (const e of incoming) {
    const k = keyFn(e)
    incomingCount.set(k, (incomingCount.get(k) || 0) + 1)
  }
  // Per key, how many incoming events to keep = incoming - existing (when positive).
  const deficit = new Map()
  for (const [k, ic] of incomingCount) {
    const ec = existingCount.get(k) || 0
    if (ic > ec) deficit.set(k, ic - ec)
  }
  const out = existing.slice()
  for (const e of incoming) {
    const k = keyFn(e)
    const d = deficit.get(k) || 0
    if (d <= 0) continue
    deficit.set(k, d - 1)
    out.push(e)
  }
  return out
}

// ---------------------------------------------------------------------------
// transcript decompose: flat events -> { mainEvents, threads }
// ---------------------------------------------------------------------------

// Reverse of composeTranscript's flatten step. Rebuilds the {mainEvents, threads}
// shape from a session's stored flat events so the merge can re-run correlation
// over the union. Lossless for everything compose needs:
//   mainEvents — top-level events EXCEPT synthesized orphans (compose remakes
//                those); real Agent parents stay, as correlation targets.
//   threads    — one per threadId, carrying its children + the correlation keys
//                and (for orphans) the carry-through fields synthesizeOrphanAgent
//                needs since the raw records are long gone.
function decompose(events) {
  const topLevelById = new Map()
  const childGroups = new Map() // threadId -> child events (in order)

  for (const e of events) {
    if (e.parentEventId == null) {
      topLevelById.set(e.id, e)
    } else {
      // threadId is the stable group key; legacy/old-case events without it fall
      // back to their parent id (still 1:1 with a thread, just not parse-stable).
      const key = e.threadId || `legacy:${e.parentEventId}`
      if (!childGroups.has(key)) childGroups.set(key, [])
      childGroups.get(key).push(e)
    }
  }

  const threads = []
  const orphanParentIds = new Set()
  for (const [threadId, children] of childGroups) {
    const parent = topLevelById.get(children[0].parentEventId) || null
    if (parent && parent.isOrphan) orphanParentIds.add(parent.id)
    const rootPrompt = children.find((c) => c.type === EVENT_TYPES.PROMPT)
    threads.push({
      id: threadId,
      events: children,
      rootPromptText: rootPrompt ? rootPrompt.text || '' : '',
      // Correlation keys, read off whichever parent currently owns the thread.
      toolUseId: parent ? parent.toolUseId || null : null,
      agentType: parent && !parent.isOrphan ? parent.agentType || null : null,
      description: parent ? parent.agentDescription || null : null,
      agentId: parent ? parent.agentId || threadId : threadId,
      // Orphan carry-through: lets synthesizeOrphanAgent reproduce the exact same
      // orphan event (id keyed on threadId is already stable) without rawRecords.
      orphanReason: parent && parent.isOrphan ? parent.orphanReason : undefined,
      compactionContext: parent && parent.isOrphan ? parent.compactionContext : undefined,
    })
  }

  // mainEvents = top-level events that are NOT synthesized orphans (compose
  // regenerates orphans from unmatched threads).
  const mainEvents = []
  for (const e of events) {
    if (e.parentEventId != null) continue
    if (orphanParentIds.has(e.id)) continue
    mainEvents.push(e)
  }

  return { mainEvents, threads }
}

// ---------------------------------------------------------------------------
// merge entry point
// ---------------------------------------------------------------------------

// Merge an incoming (freshly-parsed) session into an existing one. Returns the new
// { meta, events } for the session; existing event objects keep their ids (so
// flags / translations / thread-expansion survive). The caller replaces the stored
// session with the result.
export function mergeSession(existing, incoming) {
  // Thread-aware merge only applies when BOTH sides are transcripts. Any other
  // kind (codex rollout / history / codex-history), or a pathological cross-kind
  // sessionId collision, falls to the flat append-merge.
  if (existing.meta.kind === SESSION_KIND.TRANSCRIPT && incoming.meta.kind === SESSION_KIND.TRANSCRIPT) {
    return mergeTranscript(existing, incoming)
  }
  return mergeFlat(existing, incoming)
}

function mergeTranscript(existing, incoming) {
  const gen = nextGen(existing.events)
  const incEvents = namespaceEvents(incoming.events, gen)

  const ex = decompose(existing.events)
  const inc = decompose(incEvents)

  // Union threads by stable threadId. When the same thread arrives again, keep the
  // existing thread's identity, metadata and child ids (so flags survive), but
  // union in any genuinely new child events: an exact duplicate contributes
  // nothing, a RESUMED sub-agent transcript contributes its new tail.
  const threadById = new Map()
  for (const t of ex.threads) threadById.set(t.id, t)
  for (const t of inc.threads) {
    const cur = threadById.get(t.id)
    if (!cur) threadById.set(t.id, t)
    else cur.events = unionByKey(cur.events, t.events, transcriptKey)
  }

  // Union main events (existing kept whole, incoming deduped cross-parse only).
  const mainEvents = unionByKey(ex.mainEvents, inc.mainEvents, transcriptKey)

  const metaIdentity = {
    slug: existing.meta.slug ?? incoming.meta.slug ?? null,
    project: existing.meta.project ?? incoming.meta.project ?? null,
    gitBranch: existing.meta.gitBranch ?? incoming.meta.gitBranch ?? null,
    version: existing.meta.version ?? incoming.meta.version ?? null,
  }
  // recordCount is an informational MetadataPanel figure; sum both sides (a small
  // overcount on a pure duplicate re-add is acceptable — events are deduped, the
  // headline number is not load-bearing).
  const recordCount = (existing.meta.recordCount || 0) + (incoming.meta.recordCount || 0)

  const sessionId = existing.meta.sessionId
  const result = composeTranscript(sessionId, mainEvents, [...threadById.values()], {
    metaIdentity,
    recordCount,
    // The "no main transcript loaded" banner is about whether a main FILE was ever
    // ingested — record-level, not event-level. It's cleared once EITHER side
    // contributed a main file (i.e. was not itself sidecar-only).
    mainFileMissing: !!existing.meta.mainFileMissing && !!incoming.meta.mainFileMissing,
  })
  result.meta.parseErrors = existing.meta.parseErrors || 0

  // Pair tool_results that arrived in a different ingest than their tool_use.
  // normalize stashes a session's unconsumed tool_results on meta.unpairedResults
  // (a compaction snapshot can split a tool_use from its result across files); fold
  // any that now have a matching tool event, and carry the rest forward so a future
  // add can still pair them. This is what makes incremental == a combined ingest
  // even for compaction-split tool calls.
  const pending = { ...(existing.meta.unpairedResults || {}), ...(incoming.meta.unpairedResults || {}) }
  if (Object.keys(pending).length) {
    backfillResults(result.events, pending)
    const still = remainingUnpaired(result.events, pending)
    if (Object.keys(still).length) result.meta.unpairedResults = still
  }

  // De-orphan id migration: a thread that was an ORPHAN in the existing session
  // (its synthetic parent id was `${sessionId}:orphan:${threadId}`) may now bind to
  // a real parent contributed by the incoming main transcript. The synthetic event
  // then disappears, so any flag / note / translation / expansion the analyst put
  // ON it would dangle. Emit oldOrphanId -> newParentId so integrateSession can
  // carry that work over to the real parent. Only existing orphans matter (an
  // incoming orphan's synthetic never existed in the workspace).
  result.idRemap = buildOrphanRemap(sessionId, ex.threads, result.events)
  return result
}

// Fold a pending tool_result into its matching tool event when that event is now
// present but has no result of its own. Enrich only — never overwrite a result the
// event already carries.
function backfillResults(events, pending) {
  for (const e of events) {
    if (!e.toolUseId || e.toolResultText) continue
    const r = pending[e.toolUseId]
    if (!r) continue
    // Pair even an empty result: a tool_result record existing (content `[]`/"")
    // still means the tool returned. normalize folds it as `inputText + '\n' +
    // resultText` (the '\n' separator is added even when resultText is empty), so
    // the cross-ingest path joins with the same '\n' to match byte-for-byte.
    e.toolResultText = r.text
    e.isError = r.isError
    e.text = (e.toolInputText || '') + '\n' + r.text
  }
}

// Pending results whose tool_use is STILL absent from the event stream — keep them
// on meta so a later ingest can pair them; drop any whose tool_use has now appeared
// (folded above, or already had its own result).
function remainingUnpaired(events, pending) {
  const present = new Set()
  for (const e of events) if (e.toolUseId) present.add(e.toolUseId)
  const out = {}
  for (const id of Object.keys(pending)) if (!present.has(id)) out[id] = pending[id]
  return out
}

// Map each existing orphan thread to the real parent it bound to during this merge,
// or omit it if it stayed an orphan (its synthetic id is stable and unchanged).
function buildOrphanRemap(sessionId, existingThreads, mergedEvents) {
  const parentByThread = new Map()
  for (const e of mergedEvents) {
    if (e.parentEventId != null && e.threadId != null && !parentByThread.has(e.threadId)) {
      parentByThread.set(e.threadId, e.parentEventId)
    }
  }
  const remap = new Map()
  for (const t of existingThreads) {
    if (t.orphanReason === undefined) continue // was not an orphan
    const oldOrphanId = `${sessionId}:orphan:${t.id}`
    const newParent = parentByThread.get(t.id)
    if (newParent && newParent !== oldOrphanId) remap.set(oldOrphanId, newParent)
  }
  return remap
}

// Flat append-merge for kinds with no sub-agent threads. Dedup incoming events by
// content (their uuids/ids are positional, not stable), append the new ones, and —
// for the timestamp-ordered history kinds — re-sort by ts. Codex rollout keeps
// file order (a resume appends, so concatenation is already correct).
function mergeFlat(existing, incoming) {
  const gen = nextGen(existing.events)
  const incEvents = namespaceEvents(incoming.events, gen)

  let merged = unionByKey(existing.events, incEvents, flatKey)

  const kind = existing.meta.kind
  if (kind === SESSION_KIND.HISTORY || kind === SESSION_KIND.CODEX_HISTORY) {
    // Stable sort by ts (decorate-sort-undecorate so equal-ts order is preserved
    // regardless of engine; null ts sinks to the end keeping relative order).
    merged = merged
      .map((e, i) => [e, i])
      .sort((a, b) => (a[0].ts ?? Infinity) - (b[0].ts ?? Infinity) || a[1] - b[1])
      .map(([e]) => e)
  }

  // Preserve codex-specific identity meta; refresh the event-derived figures.
  const meta = { ...existing.meta, ...deriveMetaFromEvents(merged) }
  meta.recordCount = (existing.meta.recordCount || 0) + (incoming.meta.recordCount || 0)
  meta.parseErrors = existing.meta.parseErrors || 0
  // normalizeCodexSession lowers startTs to the session_meta start, which can be
  // earlier than any event's ts; deriveMetaFromEvents would otherwise clobber it.
  // Keep the earliest start known across the derived events and both inputs.
  const starts = [meta.startTs, existing.meta.startTs, incoming.meta.startTs].filter((v) => v != null)
  meta.startTs = starts.length ? Math.min(...starts) : null
  // Flat kinds have no sub-agent threads, hence no orphan synthetics to migrate.
  return { sessionId: existing.meta.sessionId, meta, events: merged, idRemap: new Map() }
}
