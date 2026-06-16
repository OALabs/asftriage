// Smoke test for the framework-free core (src/lib). Pure Node, no browser, no
// sample data: it runs the parser/redactor/gap logic against small inline fixtures.
import {
  detectFileKind,
  normalizeTranscriptSession,
  normalizeCodexSession,
  normalizeHistorySession,
  normalizeCodexHistorySession,
} from '../src/lib/normalize.js'
import { computeRedactionRanges, redactText, DEFAULT_FILTERS } from '../src/lib/redactors.js'
import { withGapDividers } from '../src/lib/gaps.js'

let failures = 0
function check(cond, msg) {
  if (cond) console.log(`  ok  ${msg}`)
  else {
    failures++
    console.error(`  FAIL ${msg}`)
  }
}

console.log('Claude transcript')
const transcript = [
  { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'find creds' } },
  {
    type: 'assistant',
    uuid: 'a1',
    timestamp: '2026-01-01T00:00:01Z',
    message: {
      role: 'assistant',
      model: 'claude',
      content: [
        { type: 'thinking', thinking: 'planning' },
        { type: 'text', text: 'running a command' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
      ],
    },
  },
  {
    type: 'user',
    uuid: 'u2',
    timestamp: '2026-01-01T00:00:02Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'secret.txt', is_error: false }] },
  },
]
check(detectFileKind(transcript) === 'transcript', 'detected as transcript')
const tr = normalizeTranscriptSession('S', transcript)
check(tr.events.filter((e) => e.type === 'prompt').length === 1, 'tool_result is not counted as a prompt')
check(tr.events.some((e) => e.type === 'thinking'), 'thinking event present')
const tool = tr.events.find((e) => e.type === 'tool')
check(!!tool && tool.toolResultText.includes('secret.txt'), 'tool_use paired with its tool_result')
check(new Set(tr.events.map((e) => e.id)).size === tr.events.length, 'event ids are unique')

console.log('Codex rollout')
const codex = [
  {
    type: 'session_meta',
    timestamp: '2026-01-01T00:00:00Z',
    payload: { id: 'sess', cwd: '/root', cli_version: '1.0', model_provider: 'openai', base_instructions: 'sys' },
  },
  { type: 'turn_context', timestamp: '2026-01-01T00:00:00Z', payload: { model: 'gpt' } },
  { type: 'event_msg', timestamp: '2026-01-01T00:00:01Z', payload: { type: 'user_message', message: 'hello' } },
  {
    type: 'response_item',
    timestamp: '2026-01-01T00:00:02Z',
    payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi there' }] },
  },
  {
    type: 'response_item',
    timestamp: '2026-01-01T00:00:03Z',
    payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: JSON.stringify({ cmd: 'whoami' }) },
  },
  {
    type: 'response_item',
    timestamp: '2026-01-01T00:00:04Z',
    payload: { type: 'function_call_output', call_id: 'c1', output: 'root' },
  },
]
check(detectFileKind(codex) === 'codex', 'detected as codex')
const cx = normalizeCodexSession('sess', codex)
check(cx.events.some((e) => e.type === 'prompt' && e.text === 'hello'), 'codex user prompt extracted')
check(cx.events.some((e) => e.type === 'response' && e.text === 'hi there'), 'codex assistant text extracted')
const exec = cx.events.find((e) => e.type === 'tool' && e.toolName === 'exec_command')
check(!!exec && exec.toolInputText.includes('whoami') && exec.toolResultText.includes('root'), 'exec_command paired with output by call_id')
check(cx.meta.provider === 'openai' && cx.meta.systemPrompt === 'sys', 'codex metadata (provider, base_instructions) extracted')

console.log('History formats')
const hist = [{ display: 'do the thing', timestamp: 1700000000000, project: '/p', sessionId: 'h1' }]
check(detectFileKind(hist) === 'history', 'detected as history')
check(normalizeHistorySession('h1', hist).events[0].text === 'do the thing', 'history prompt extracted')
const chist = [{ session_id: 'c', ts: 1700000000, text: 'run cmd' }]
check(detectFileKind(chist) === 'codex-history', 'detected as codex-history')
check(normalizeCodexHistorySession('c', chist).events[0].text === 'run cmd', 'codex-history prompt extracted')

console.log('Redaction')
const text = 'contact a@b.com at 10.0.0.5'
const red = redactText(text, computeRedactionRanges(text, DEFAULT_FILTERS))
check(!red.includes('a@b.com') && !red.includes('10.0.0.5'), 'email and IPv4 are masked')
check(red.length === text.length, 'redaction preserves length (reversible overlay)')

console.log('Gaps')
const gapList = withGapDividers([{ id: 'e0', ts: 0 }, { id: 'e1', ts: 10 * 60000 }], 5)
check(gapList.some((i) => i.kind === 'gap'), 'gap divider injected past the threshold')
check(gapList.every((i) => i.id != null), 'every render item carries a stable id')

if (failures) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll checks passed')
