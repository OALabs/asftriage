import { CASE_SCHEMA_VERSION } from './constants.js'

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
  return data
}

function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}`
}
