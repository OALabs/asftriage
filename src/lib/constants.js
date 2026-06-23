// Shared constants for asftriage.

// Timeline event types. `gap` is injected at render time, not produced by the parser.
// `agent` is a separate top-level type for sub-agent (Task/Agent tool) invocations
// — it's the "start of a sub-agent loop" and renders left-justified like a user
// prompt rather than centred like other tool calls. Search, collapse-all, and
// type-color all key on this; the warm-amber palette below distinguishes it from
// generic tool teal.
export const EVENT_TYPES = {
  PROMPT: 'prompt',
  RESPONSE: 'response',
  THINKING: 'thinking',
  TOOL: 'tool',
  AGENT: 'agent',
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
      [EVENT_TYPES.AGENT]: '#e8a45c', // warm amber — sub-agent loop start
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
      [EVENT_TYPES.AGENT]: '#c97c1a', // deeper amber for light theme contrast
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

// v4: events carry `threadId` (sub-agent thread identity) and orphan Agent events
// carry the sidecar `toolUseId`, so logs added to a saved case later can dedup and
// re-correlate sub-agent threads without the original files. Pre-v4 cases still
// load and still merge — merge's decompose falls back to grouping children by
// parentEventId when threadId is absent (slightly weaker cross-parse dedup).
// v3: sub-agent invocations are now `type: 'agent'` (was `type: 'tool'` with
// toolName matching AGENT_TOOL_NAMES). v2 case files migrate on load.
// v2: events may carry parentEventId/depth (sub-agent threads flattened into the
// main events array instead of nested on event.thread). v1 case files migrate on load.
export const CASE_SCHEMA_VERSION = 4
export const DEFAULT_GAP_THRESHOLD_MIN = 60

// Names of the sub-agent / task tool across Claude Code versions. The tool was
// renamed Task -> Agent in ~v2.1; both produce the same input shape.
export const AGENT_TOOL_NAMES = new Set(['Task', 'Agent'])

// Event types that render LEFT-JUSTIFIED in the timeline (chat-style offset, the
// "start of a loop" idiom — User prompts start the main loop, Agent calls start
// a sub-agent loop). The Minimap also uses this set to pick the row's x-offset
// so its colored bands line up horizontally with the timeline boxes.
export const LEFT_OFFSET_TYPES = new Set([EVENT_TYPES.PROMPT, EVENT_TYPES.AGENT])
