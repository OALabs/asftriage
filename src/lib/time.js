// Timestamp formatting in an arbitrary IANA timezone.

const cache = {}

function fmt(tz) {
  if (!cache[tz]) {
    cache[tz] = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  }
  return cache[tz]
}

export function formatTs(ms, tz = 'UTC') {
  if (ms == null || Number.isNaN(ms)) return '—'
  try {
    const parts = fmt(tz).format(new Date(ms))
    return `${parts} ${tzAbbrev(tz)}`
  } catch {
    return new Date(ms).toISOString()
  }
}

export function formatTsShort(ms, tz = 'UTC') {
  if (ms == null || Number.isNaN(ms)) return '—'
  try {
    return fmt(tz).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString()
  }
}

function tzAbbrev(tz) {
  if (tz === 'UTC') return 'UTC'
  return tz.split('/').pop().replace(/_/g, ' ')
}

export function listTimezones() {
  try {
    const zones = Intl.supportedValuesOf('timeZone')
    return ['UTC', ...zones.filter((z) => z !== 'UTC')]
  } catch {
    return ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Prague', 'Asia/Tokyo']
  }
}
