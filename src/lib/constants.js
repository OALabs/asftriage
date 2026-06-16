// Shared constants for asftriage.

// Timeline event types. `gap` is injected at render time, not produced by the parser.
export const EVENT_TYPES = {
  PROMPT: 'prompt',
  RESPONSE: 'response',
  THINKING: 'thinking',
  TOOL: 'tool',
  SYSTEM: 'system',
  GAP: 'gap',
}

// IDA Pro-inspired palettes. Each theme defines per-event-type colors used by the
// canvas views (minimap / activity timeline) and the in-box type markers/text.
// Consumed via typeColor()/errorColor() below.
const THEME_COLORS = {
  dark: {
    type: {
      [EVENT_TYPES.PROMPT]: '#569cd6', // IDA dark keyword blue
      [EVENT_TYPES.RESPONSE]: '#d4d4d4', // default text
      [EVENT_TYPES.THINKING]: '#c586c0', // macro/comment magenta
      [EVENT_TYPES.TOOL]: '#4ec9b0', // type teal
      [EVENT_TYPES.SYSTEM]: '#808080',
      [EVENT_TYPES.GAP]: '#5a5a5a',
    },
    error: '#f44747',
    canvasBg: '#1b1b1b',
  },
  light: {
    type: {
      [EVENT_TYPES.PROMPT]: '#0000c0', // IDA classic blue
      [EVENT_TYPES.RESPONSE]: '#1a1a1a',
      [EVENT_TYPES.THINKING]: '#9b009b', // purple
      [EVENT_TYPES.TOOL]: '#007f7f', // teal
      [EVENT_TYPES.SYSTEM]: '#808080',
      [EVENT_TYPES.GAP]: '#b0b0b0',
    },
    error: '#c00000',
    canvasBg: '#ffffff',
  },
}

export function typeColor(theme, type) {
  const t = THEME_COLORS[theme] || THEME_COLORS.dark
  return t.type[type] || (theme === 'light' ? '#555' : '#999')
}
export function errorColor(theme) {
  return (THEME_COLORS[theme] || THEME_COLORS.dark).error
}

export const FLAG_COLORS = [
  { name: 'red', value: '#e51400' },
  { name: 'orange', value: '#d8841a' },
  { name: 'green', value: '#1f9c4a' },
  { name: 'blue', value: '#1e6fd6' },
  { name: 'purple', value: '#9b30c0' },
]

export const SESSION_KIND = {
  TRANSCRIPT: 'transcript',
  HISTORY: 'history',
  // Codex CLI rollout sessions and its `.codex-history.jsonl` command index.
  CODEX: 'codex',
  CODEX_HISTORY: 'codex-history',
}

export const CASE_SCHEMA_VERSION = 1
export const DEFAULT_GAP_THRESHOLD_MIN = 60
