// Translation via the keyless (unofficial) Google translate endpoint. This sends
// text off-machine — callers must gate on an explicit user opt-in/warning.

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
const MAX_CHUNK = 1800 // keep query string well under URL limits

// Split text into chunks under MAX_CHUNK, preferring line/sentence boundaries.
function chunkText(text) {
  if (text.length <= MAX_CHUNK) return [text]
  const chunks = []
  let buf = ''
  for (const part of text.split(/(\n)/)) {
    if ((buf + part).length > MAX_CHUNK && buf) {
      chunks.push(buf)
      buf = ''
    }
    if (part.length > MAX_CHUNK) {
      // hard-split an over-long single line
      for (let i = 0; i < part.length; i += MAX_CHUNK) chunks.push(part.slice(i, i + MAX_CHUNK))
    } else {
      buf += part
    }
  }
  if (buf) chunks.push(buf)
  return chunks
}

async function translateChunk(text) {
  const url = `${ENDPOINT}?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(text)}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  // data[0] is an array of [translatedSegment, originalSegment, ...]
  if (!Array.isArray(data) || !Array.isArray(data[0])) return ''
  return data[0].map((seg) => (seg && seg[0]) || '').join('')
}

export async function translateToEnglish(text) {
  if (!text || !text.trim()) return text
  const chunks = chunkText(text)
  const out = []
  for (const c of chunks) {
    out.push(await translateChunk(c))
  }
  return out.join('')
}
