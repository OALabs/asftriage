// Streaming parser worker: ingests one or more dropped files, parses line-delimited
// JSON, groups by sessionId, and posts normalized sessions back to the main thread.

import {
  detectFileKind,
  normalizeTranscriptSession,
  normalizeHistorySession,
  normalizeCodexSession,
  normalizeCodexHistorySession,
} from '../lib/normalize.js'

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

  for (const file of files) {
    const sniff = []
    let parseErrors = 0
    let kind = null
    // Codex rollout files have no per-record sessionId — every record belongs to
    // the single session identified by the file's session_meta. Buffer them and
    // flush under that id once the file is fully read.
    const codexRecords = []
    let codexSessionId = null

    await streamLines(file, (line, loaded, size) => {
      if (!line) return
      let obj
      try {
        obj = JSON.parse(line)
      } catch {
        parseErrors++
        return
      }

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
        bucket(sessions, obj, k)
      }
    }, (loaded, size) => {
      self.postMessage({ type: 'progress', fileName: file.name, loaded, total: size })
    })

    // Flush a buffered Codex rollout file under its session id (fall back to the
    // file name when no session_meta was present).
    if (codexRecords.length) {
      const sid = codexSessionId || file.name || '__unknown__'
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
    // Skip metadata-only buckets (e.g. records lacking a sessionId) that
    // produce no timeline events.
    if (!result.events.length) continue
    result.meta.parseErrors = 0
    self.postMessage({ type: 'session', sessionId, meta: result.meta, events: result.events })
    sessionCount++
  }

  self.postMessage({ type: 'done', sessionCount, parseErrors: totalParseErrors })
}

function bucket(sessions, obj, kind) {
  const sessionId = obj.sessionId || '__unknown__'
  if (!sessions.has(sessionId)) sessions.set(sessionId, { kind, records: [] })
  const entry = sessions.get(sessionId)
  // history records mixed with transcript records: prefer transcript kind.
  if (kind === 'transcript') entry.kind = 'transcript'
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
