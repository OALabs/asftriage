// Streaming parser worker: ingests one or more dropped files, parses line-delimited
// JSON, groups by sessionId, and posts normalized sessions back to the main thread.

import {
  detectFileKind,
  normalizeTranscriptSession,
  normalizeHistorySession,
  normalizeCodexSession,
  normalizeCodexHistorySession,
} from '../lib/normalize.js'
import {
  LOG_EXT_RE,
  AGENT_META_RE,
  AGENT_JSONL_RE,
  TRANSCRIPT_SESSION_RE,
  basename,
} from '../lib/fileMatch.js'

self.onmessage = async (e) => {
  const { type, files } = e.data
  if (type !== 'parse') return
  try {
    await parseFiles(files)
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message ? err.message : err) })
  }
}

async function parseFiles(files) {
  // sessionId -> { kind, records[] }
  const sessions = new Map()
  let totalParseErrors = 0

  // 1. Allowlist filter + sidecar partition. Non-log files are dropped silently.
  //    Pairing uses normalized basenames so a folder drop where File.name
  //    includes a relative path still matches.
  const logFiles = []
  const metaFiles = []
  for (const f of files) {
    const name = basename(f)
    if (!LOG_EXT_RE.test(name)) continue
    if (AGENT_META_RE.test(name)) metaFiles.push({ file: f, name })
    else logFiles.push({ file: f, name })
  }

  // 2. Pre-read agent-*.meta.json sidecars into a stem -> meta map. These files
  //    are single JSON objects (not line-delimited), so read them one-shot.
  //    Real meta files observed in ~/.claude/projects in the wild always carry
  //    `agentType` plus opportunistic `description` and `toolUseId`.
  //    toolUseId is the parent tool_use.id in the main transcript and is the
  //    deterministic correlation key when present; when absent, correlation
  //    falls back to root-prompt match. Keep any meta with at least one
  //    populated field so the v2.x normalize path can promote agentType /
  //    description onto the parent chip.
  const metaByStem = new Map()
  for (const { file, name } of metaFiles) {
    const stem = name.match(AGENT_META_RE)[1]
    try {
      const obj = JSON.parse(await file.text())
      if (!obj || typeof obj !== 'object') continue
      if (obj.agentType || obj.toolUseId || obj.description) {
        if (metaByStem.has(stem)) {
          // Two metas with the same stem in one drop — pathological, but
          // possible if the user dragged in overlapping snapshots. First wins
          // (matches typical OS folder-walk read order); count the rest as
          // parse errors so the analyst sees a signal.
          totalParseErrors++
          continue
        }
        metaByStem.set(stem, {
          agentType: obj.agentType || null,
          toolUseId: obj.toolUseId || null,
          description: obj.description || null,
        })
      }
    } catch {
      // Malformed meta file — count as a parse error.
      totalParseErrors++
    }
  }

  // 3. Stream every log file. Sub-agent jsonl records get `__asfMeta` stamped
  //    on (correlation hint for the normalizer); transcripts get a per-file
  //    sessionId fallback so records that don't carry their own sessionId
  //    (file-history-snapshot, etc.) bucket with their siblings instead of
  //    forming a phantom `__unknown__` session.
  for (const { file, name } of logFiles) {
    const sniff = []
    let parseErrors = 0
    let kind = null
    // Codex rollout files have no per-record sessionId — every record belongs to
    // the single session identified by the file's session_meta. Buffer them and
    // flush under that id once the file is fully read.
    const codexRecords = []
    let codexSessionId = null

    const agentStemMatch = name.match(AGENT_JSONL_RE)
    const subagentMeta = agentStemMatch ? metaByStem.get(agentStemMatch[1]) || null : null

    // Per-file sessionId attribution.
    //
    // Most transcript records carry their own sessionId. A few v2.x record
    // types (notably `file-history-snapshot`) don't, and we want them to bucket
    // with their siblings instead of forming a phantom `__unknown__` session.
    //
    // But this fallback is only safe when the FILE represents a single
    // session. Claude Code can append to a transcript across resumes, in which
    // case one file legitimately carries multiple sessionIds — attributing
    // sessionId-less records to the first session seen would mis-bind them.
    // So: collect candidate sessionIds across the whole file, defer stamping
    // sessionId-less records until end-of-file, and only stamp when exactly
    // one distinct sessionId was observed.
    //
    // Candidates are seeded with the filename match (transcripts named
    // `<sessionId>.jsonl`) so a sessionId-less-only file still resolves.
    const fileSessionMatch = name.match(TRANSCRIPT_SESSION_RE)
    const observedSessionIds = new Set()
    if (fileSessionMatch) observedSessionIds.add(fileSessionMatch[1])
    const orphanRecords = [] // sessionId-less transcript records, awaiting attribution

    await streamLines(file, (line, loaded, size) => {
      if (!line) return
      let obj
      try {
        obj = JSON.parse(line)
      } catch {
        parseErrors++
        return
      }

      // Stamp sidecar meta defensively — only when the field is genuinely
      // missing. `!('__asfMeta' in obj)` (vs `==`/`!=` null) explicitly
      // distinguishes "field not present" from "field present and null".
      if (subagentMeta && !('__asfMeta' in obj)) obj.__asfMeta = subagentMeta

      if (kind === null) {
        sniff.push(obj)
        if (sniff.length >= 5) {
          kind = detectFileKind(sniff)
        }
      }

      const k = kind || detectFileKind([obj])
      if (k === 'codex') {
        if (obj.type === 'session_meta' && obj.payload && obj.payload.id) {
          codexSessionId = obj.payload.id
        }
        codexRecords.push(obj)
      } else if (k === 'codex-history') {
        bucketCodex(sessions, obj.session_id || '__unknown__', obj, 'codex-history')
      } else {
        // Transcript record. If it carries a sessionId, bucket immediately;
        // otherwise hold it for the post-stream attribution pass.
        if (typeof obj.sessionId === 'string' && obj.sessionId) {
          observedSessionIds.add(obj.sessionId)
          bucket(sessions, obj, k)
        } else {
          orphanRecords.push(obj)
        }
      }
    }, (loaded, size) => {
      self.postMessage({ type: 'progress', fileName: name, loaded, total: size })
    })

    // Drain held sessionId-less records. Only attribute to the file's session
    // when the attribution is unambiguous; in a true multi-session file the
    // analyst is better served by an explicit `__unknown__` bucket than a
    // silent mis-attribution.
    if (orphanRecords.length) {
      const attrId = observedSessionIds.size === 1 ? [...observedSessionIds][0] : null
      for (const rec of orphanRecords) {
        if (attrId) rec.sessionId = attrId
        // bucket() reads obj.sessionId || '__unknown__' so the no-attrId path
        // naturally lands in __unknown__.
        bucket(sessions, rec, 'transcript')
      }
    }

    // Flush a buffered Codex rollout file under its session id (fall back to the
    // file name when no session_meta was present).
    if (codexRecords.length) {
      const sid = codexSessionId || name || '__unknown__'
      for (const rec of codexRecords) bucketCodex(sessions, sid, rec, 'codex')
    }

    totalParseErrors += parseErrors
  }

  // Normalize each session and stream results back.
  let sessionCount = 0
  for (const [sessionId, entry] of sessions) {
    let result
    if (entry.kind === 'history') {
      result = normalizeHistorySession(sessionId, entry.records)
    } else if (entry.kind === 'codex') {
      result = normalizeCodexSession(sessionId, entry.records)
    } else if (entry.kind === 'codex-history') {
      result = normalizeCodexHistorySession(sessionId, entry.records)
    } else {
      result = normalizeTranscriptSession(sessionId, entry.records)
    }
    // Skip buckets that produced no events AND carry nothing mergeable. Every real
    // session emits at least one event: prompts/responses/tools, SYSTEM events for
    // v2.x record types (file-history-snapshot, permission-mode, …), or synthesized
    // orphan Agent events for sidechain-only buckets. A bucket with records but ZERO
    // events therefore contains no recognizable transcript content — a non-transcript
    // .jsonl that happened to carry a sessionId-shaped field (MCP debug logs, cache
    // dumps), which a whole-folder drop sweeps in. Listing those as openable, empty
    // sessions floods the picker with junk, so drop them.
    //   The `unpairedResults` guard is the one exception: a (pathological) bucket of
    // only tool_result records emits no events but stashes results whose tool_use
    // lives in another file; keep it so a later merge can still pair them rather than
    // silently discard mergeable forensic data.
    if (!result.events.length && !result.meta.unpairedResults) continue
    result.meta.parseErrors = 0
    self.postMessage({ type: 'session', sessionId, meta: result.meta, events: result.events })
    sessionCount++
  }

  self.postMessage({ type: 'done', sessionCount, parseErrors: totalParseErrors })
}

function bucket(sessions, obj, kind) {
  const sessionId = obj.sessionId || '__unknown__'
  if (!sessions.has(sessionId)) sessions.set(sessionId, { kind, records: [], seen: new Set() })
  const entry = sessions.get(sessionId)
  // history records mixed with transcript records: prefer transcript kind.
  if (kind === 'transcript') entry.kind = 'transcript'
  // Within-run record dedup, keep-first. A whole-project / multi-file drop can
  // include overlapping resumed transcripts (the same uuid-bearing records in
  // two files); without this they'd double in the timeline. Keep-first preserves
  // file order so the surviving records' positional ids stay stable. Records
  // without a uuid (v2.x system records: permission-mode / file-history-snapshot,
  // and history.jsonl rows) can't be keyed this way and are always kept — the
  // event-level merge engine handles their cross-run dedup by content.
  if (obj.uuid) {
    // Defensive: a sessionId touched by bucketCodex first won't have a `seen`
    // set (pathological cross-kind id collision, but the worker doesn't prevent it).
    const seen = entry.seen || (entry.seen = new Set())
    if (seen.has(obj.uuid)) return
    seen.add(obj.uuid)
  }
  entry.records.push(obj)
}

// Bucket a Codex record under an explicit session id (Codex records do not carry
// a per-record sessionId field).
function bucketCodex(sessions, sessionId, obj, kind) {
  if (!sessions.has(sessionId)) sessions.set(sessionId, { kind, records: [] })
  const entry = sessions.get(sessionId)
  // A full rollout session supersedes a same-id command-history bucket.
  if (kind === 'codex') entry.kind = 'codex'
  entry.records.push(obj)
}

// Stream a File as UTF-8 lines, invoking onLine(line, loaded, size) per line and
// onProgress(loaded, size) periodically.
async function streamLines(file, onLine, onProgress) {
  const size = file.size
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let loaded = 0
  let sinceProgress = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    loaded += value.length
    sinceProgress += value.length
    buffer += value
    let nl
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      onLine(line.trim(), loaded, size)
    }
    if (sinceProgress > 2_000_000) {
      onProgress(loaded, size)
      sinceProgress = 0
    }
  }
  if (buffer.trim()) onLine(buffer.trim(), loaded, size)
  onProgress(size, size)
}
