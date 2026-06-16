// Heuristic, non-destructive redaction. Each detector returns [start,end) ranges
// over the ORIGINAL text. Rendering replaces those spans with '*' per char; the
// original is always retained so redaction is fully reversible.
//
// This is a forensic aid, not a guarantee — it favors catching common PII/secrets
// (IPs, hosts, creds, cards) over precision.
//
// Filters are serializable config (pattern is a regex *source* string, not a live
// RegExp) so the UI store can enable/disable, add and remove them, and persist the
// set in a case file. Built-in filters ship enabled with a human description of
// what they target; analysts can toggle any of them or add their own.

// id is a stable key used by the UI for v-for / toggle / remove. For built-ins it
// equals the detector name; custom filters get a generated id from the store.
export const DEFAULT_FILTERS = [
  // PEM private keys (whole block)
  {
    id: 'pem',
    name: 'PEM key blocks',
    description: 'Private key / certificate blocks (-----BEGIN…END-----)',
    pattern: '-----BEGIN [^-]+-----[\\s\\S]*?-----END [^-]+-----',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'aws',
    name: 'AWS access key',
    description: 'AWS access key IDs (AKIA…)',
    pattern: '\\bAKIA[0-9A-Z]{16}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'jwt',
    name: 'JWT',
    description: 'JSON Web Tokens (eyJ….….…)',
    pattern: '\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'bearer',
    name: 'Bearer / Authorization',
    description: 'Bearer or Authorization header tokens',
    pattern: '\\b(?:Bearer|Authorization:?)\\s+[A-Za-z0-9._-]{8,}',
    flags: 'gi',
    builtin: true,
    enabled: true,
  },
  {
    id: 'secret-kv',
    name: 'Secret key=value',
    description: 'Secrets in key=value form (password, secret, token, api_key…)',
    pattern: '\\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\\b\\s*[:=]\\s*["\']?([^\\s"\',;]+)',
    flags: 'gi',
    captureGroup: 1,
    builtin: true,
    enabled: true,
  },
  {
    id: 'cc',
    name: 'Credit card',
    description: 'Credit card numbers (Luhn-validated)',
    pattern: '\\b(?:\\d[ -]?){13,19}\\b',
    flags: 'g',
    luhn: true,
    builtin: true,
    enabled: true,
  },
  {
    id: 'email',
    name: 'Email address',
    description: 'Email addresses',
    pattern: '\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'ipv4',
    name: 'IPv4 address',
    description: 'IPv4 addresses',
    pattern: '\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'ipv6',
    name: 'IPv6 address',
    description: 'IPv6 addresses (loose match)',
    pattern: '\\b(?:[A-Fa-f0-9]{1,4}:){2,7}[A-Fa-f0-9]{1,4}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'mac',
    name: 'MAC address',
    description: 'Ethernet/Wi-Fi MAC addresses',
    pattern: '\\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
  {
    id: 'url',
    name: 'URL',
    description: 'http/https URLs (host + path)',
    pattern: '\\bhttps?:\\/\\/[^\\s"\'<>)]+',
    flags: 'gi',
    builtin: true,
    enabled: true,
  },
  {
    id: 'home-user',
    name: 'Home dir username',
    description: 'Unix home-directory usernames (/Users/<name>, /home/<name>)',
    pattern: '\\b(?:\\/Users\\/|\\/home\\/)([A-Za-z0-9._-]+)',
    flags: 'g',
    captureGroup: 1,
    builtin: true,
    enabled: true,
  },
  {
    id: 'username',
    name: 'Username field',
    description: 'Usernames in user=/login: form',
    pattern: '\\b(?:user(?:name)?|login)\\b\\s*[:=]\\s*["\']?([A-Za-z0-9._@-]+)',
    flags: 'gi',
    captureGroup: 1,
    builtin: true,
    enabled: true,
  },
  {
    id: 'fqdn',
    name: 'Hostname (FQDN)',
    description: 'Fully-qualified domain names',
    pattern: '\\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\\.)+[a-zA-Z]{2,}\\b',
    flags: 'g',
    builtin: true,
    enabled: true,
  },
]

// A fresh, deep copy of the defaults — used to seed the store and to reset.
export function defaultFilters() {
  return DEFAULT_FILTERS.map((f) => ({ ...f }))
}

// Escape a literal string so it can be used as a regex source (for "redact this
// exact selection"). Newlines are kept literal so multi-line selections match.
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Build a redaction filter that matches an exact literal string (e.g. text the
// analyst selected and chose to redact).
export function literalFilter(text, id) {
  const label = text.replace(/\s+/g, ' ').trim()
  return {
    id,
    name: 'Selection: ' + (label.length > 24 ? label.slice(0, 24) + '…' : label),
    description: 'Manually added from a text selection',
    pattern: escapeRegex(text),
    flags: 'g',
    builtin: false,
    enabled: true,
  }
}

// Compile a filter's serializable pattern into a live global RegExp. The global
// flag is required for the exec() scan loop, so it is forced on. Returns null for
// an invalid pattern (so a bad custom regex degrades to "matches nothing").
function compile(filter) {
  try {
    const flags = filter.flags && filter.flags.includes('g') ? filter.flags : (filter.flags || '') + 'g'
    return new RegExp(filter.pattern, flags)
  } catch {
    return null
  }
}

function luhnValid(numStr) {
  const digits = numStr.replace(/[^\d]/g, '')
  if (digits.length < 13) return false
  let sum = 0
  let alt = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48
    if (alt) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    alt = !alt
  }
  return sum % 10 === 0
}

// Compute redaction ranges for a piece of text. `filters` is the active filter set
// (defaults to the built-ins); disabled filters are skipped. Returns merged,
// sorted ranges.
export function computeRedactionRanges(text, filters = DEFAULT_FILTERS) {
  if (!text) return []
  const ranges = []
  for (const filter of filters) {
    if (filter.enabled === false) continue
    const re = compile(filter)
    if (!re) continue
    re.lastIndex = 0
    let m
    while ((m = re.exec(text)) !== null) {
      if (m.index === re.lastIndex) re.lastIndex++ // avoid zero-width loops
      let start = m.index
      let end = m.index + m[0].length
      if (filter.captureGroup && m[filter.captureGroup]) {
        // redact only the captured secret/username, keep the key visible
        const gi = m[0].indexOf(m[filter.captureGroup])
        if (gi >= 0) {
          start = m.index + gi
          end = start + m[filter.captureGroup].length
        }
      }
      if (filter.luhn && !luhnValid(m[0])) continue
      ranges.push([start, end])
    }
  }
  return mergeRanges(ranges)
}

function mergeRanges(ranges) {
  if (!ranges.length) return ranges
  ranges.sort((a, b) => a[0] - b[0])
  const out = [ranges[0].slice()]
  for (let i = 1; i < ranges.length; i++) {
    const last = out[out.length - 1]
    if (ranges[i][0] <= last[1]) {
      last[1] = Math.max(last[1], ranges[i][1])
    } else {
      out.push(ranges[i].slice())
    }
  }
  return out
}

// Produce a redacted copy of text with each range replaced by '*' per char
// (newlines preserved so layout is stable).
export function redactText(text, ranges) {
  if (!ranges || !ranges.length) return text
  let out = ''
  let cursor = 0
  for (const [s, e] of ranges) {
    out += text.slice(cursor, s)
    out += text.slice(s, e).replace(/[^\n]/g, '*')
    cursor = e
  }
  out += text.slice(cursor)
  return out
}
