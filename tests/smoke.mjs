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
import {
  LOG_EXT_RE,
  AGENT_META_RE,
  AGENT_JSONL_RE,
  TRANSCRIPT_SESSION_RE,
  basename,
} from '../src/lib/fileMatch.js'
import { mergeSession } from '../src/lib/merge.js'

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

console.log('Legacy sub-agent threads (inline isSidechain + Task)')
// Old Claude Code: sub-agent records share the main .jsonl with isSidechain:true,
// parentUuid linking, and the tool was named "Task". Each thread root prompt
// matches the parent Task tool_use input.prompt verbatim.
const legacy = [
  { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'S', message: { role: 'user', content: 'kick off' } },
  {
    type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'S',
    message: {
      role: 'assistant', model: 'claude',
      content: [{ type: 'tool_use', id: 'tu_legacy', name: 'Task', input: { subagent_type: 'researcher', prompt: 'research X' } }],
    },
  },
  // Sidechain: one user prompt that matches the Task's input.prompt, then one assistant text reply.
  { type: 'user', uuid: 'sa1', parentUuid: null, isSidechain: true, timestamp: '2026-01-01T00:00:02Z', sessionId: 'S', message: { role: 'user', content: 'research X' } },
  { type: 'assistant', uuid: 'sa2', parentUuid: 'sa1', isSidechain: true, timestamp: '2026-01-01T00:00:03Z', sessionId: 'S', message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text: 'here is the research' }] } },
]
const leg = normalizeTranscriptSession('S', legacy)
const legTask = leg.events.find((e) => e.type === 'agent' && e.toolName === 'Task')
check(!!legTask && legTask.agentType === 'researcher', 'legacy Task tool exposes agentType')
const legChildren = leg.events.filter((e) => e.parentEventId === legTask.id)
check(legChildren.length === 2, 'legacy sidechain events flattened under their Task parent')
check(leg.meta.unattachedThreads === 0 && leg.meta.unattachedAgents === 0, 'legacy: no unattached threads/agents')

console.log('v2.x sub-agent threads (sidecar Agent tool, agentId-grouped)')
// New format: tool renamed Agent; sub-agent records live in agent-<id>.jsonl
// and carry an `agentId` field natively (Claude Code stamps it on every
// sidechain record). The worker also attaches __asfMeta from the matching
// agent-<id>.meta.json. Correlation is by toolUseId from __asfMeta — the
// sub-agent's first message can diverge from the parent's input.prompt.
const main2 = [
  {
    type: 'assistant', uuid: 'aa1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'S2',
    message: {
      role: 'assistant', model: 'claude',
      content: [{ type: 'tool_use', id: 'tu_v2', name: 'Agent', input: { subagent_type: 'ctf-solver', prompt: 'solve forensics' } }],
    },
  },
]
const side2 = [
  { type: 'user', uuid: 'sb1', parentUuid: null, isSidechain: true, agentId: 'aid_v2', timestamp: '2026-01-01T00:00:02Z', sessionId: 'S2', __asfMeta: { toolUseId: 'tu_v2', agentType: 'ctf-solver', description: 'Solve the turn' }, message: { role: 'user', content: 'different opening line that does not match the parent prompt' } },
  { type: 'assistant', uuid: 'sb2', parentUuid: 'sb1', isSidechain: true, agentId: 'aid_v2', timestamp: '2026-01-01T00:00:03Z', sessionId: 'S2', __asfMeta: { toolUseId: 'tu_v2', agentType: 'ctf-solver', description: 'Solve the turn' }, message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text: 'done' }] } },
]
const v2 = normalizeTranscriptSession('S2', [...main2, ...side2])
const v2Agent = v2.events.find((e) => e.type === 'agent' && e.toolName === 'Agent')
check(!!v2Agent && v2Agent.agentType === 'ctf-solver', 'v2.x Agent tool exposes agentType')
check(v2Agent.agentDescription === 'Solve the turn', 'meta description promoted onto parent for tooltip')
check(v2.events.some((e) => e.parentEventId === v2Agent.id), 'v2.x sidecar thread flattened under Agent parent')
check(v2Agent.threadChildCount === 2, 'threadChildCount stamped at flatten time (O(1) UI read)')
check(v2.meta.unattachedAgents === 0, 'v2.x: agent correlated despite mismatched prompt text')

console.log('compact_boundary breaks parentUuid chain but agentId keeps thread together')
// Real Claude Code captures compact long sub-agent sessions; the compactor
// inserts `system / compact_boundary` records with parentUuid:null mid-thread,
// which would have split a parentUuid-walk into multiple disjoint threads. The
// agentId-grouping path groups by file-native agentId and keeps them whole.
const compactMain = [
  {
    type: 'assistant', uuid: 'cm1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Sc',
    message: {
      role: 'assistant', model: 'm',
      content: [{ type: 'tool_use', id: 'tu_c', name: 'Agent', input: { subagent_type: 'solver', prompt: 'p' } }],
    },
  },
]
const compactSide = [
  // Segment 1
  { type: 'user', uuid: 'cs1', parentUuid: null, isSidechain: true, agentId: 'aid_c', timestamp: '2026-01-01T00:00:02Z', sessionId: 'Sc', __asfMeta: { toolUseId: 'tu_c', agentType: 'solver' }, message: { role: 'user', content: 'p' } },
  { type: 'assistant', uuid: 'cs2', parentUuid: 'cs1', isSidechain: true, agentId: 'aid_c', timestamp: '2026-01-01T00:00:03Z', sessionId: 'Sc', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'first segment' }] } },
  // Compact boundary breaks parentUuid chain
  { type: 'system', subtype: 'compact_boundary', uuid: 'cs3', parentUuid: null, logicalParentUuid: 'cs2', isSidechain: true, agentId: 'aid_c', timestamp: '2026-01-01T00:00:04Z', sessionId: 'Sc', content: 'compaction occurred' },
  // Segment 2 — root parentUuid:null but same agentId
  { type: 'user', uuid: 'cs4', parentUuid: null, isSidechain: true, agentId: 'aid_c', timestamp: '2026-01-01T00:00:05Z', sessionId: 'Sc', message: { role: 'user', content: 'post-compaction continuation' } },
  { type: 'assistant', uuid: 'cs5', parentUuid: 'cs4', isSidechain: true, agentId: 'aid_c', timestamp: '2026-01-01T00:00:06Z', sessionId: 'Sc', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'second segment' }] } },
]
const cv = normalizeTranscriptSession('Sc', [...compactMain, ...compactSide])
const cvAgent = cv.events.find((e) => e.type === 'agent' && e.toolName === 'Agent')
const cvChildren = cv.events.filter((e) => e.parentEventId === cvAgent.id)
check(cvChildren.length === 5, 'compact_boundary segments stay together as one thread (5 children, not split)')
check(cv.meta.unattachedThreads === 0, 'no orphan threads after compaction split via agentId grouping')

console.log('toolUseId correlation wins over prompt-text fallback')
// Two threads, two agents, different agentId per thread. If we correlated by
// prompt-text alone we'd swap them (the prompts are crossed). toolUseId is the
// deterministic primary; assert it wins.
const cross = [
  { type: 'assistant', uuid: 'ac1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'S3', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'A', name: 'Agent', input: { subagent_type: 'a', prompt: 'PROMPT_A' } }] } },
  { type: 'assistant', uuid: 'ac2', timestamp: '2026-01-01T00:00:02Z', sessionId: 'S3', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'B', name: 'Agent', input: { subagent_type: 'b', prompt: 'PROMPT_B' } }] } },
  // Thread for B is stamped to toolUseId=B but its root prompt is PROMPT_A
  // (i.e. would attach to A by prompt-text). toolUseId must win.
  { type: 'user', uuid: 'tb1', parentUuid: null, isSidechain: true, agentId: 'aid_b', timestamp: '2026-01-01T00:00:03Z', sessionId: 'S3', __asfMeta: { toolUseId: 'B' }, message: { role: 'user', content: 'PROMPT_A' } },
  { type: 'assistant', uuid: 'tb2', parentUuid: 'tb1', isSidechain: true, agentId: 'aid_b', timestamp: '2026-01-01T00:00:04Z', sessionId: 'S3', __asfMeta: { toolUseId: 'B' }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'B reply' }] } },
  // Thread for A: stamped to toolUseId=A, root prompt happens to be PROMPT_B.
  { type: 'user', uuid: 'ta1', parentUuid: null, isSidechain: true, agentId: 'aid_a', timestamp: '2026-01-01T00:00:05Z', sessionId: 'S3', __asfMeta: { toolUseId: 'A' }, message: { role: 'user', content: 'PROMPT_B' } },
  { type: 'assistant', uuid: 'ta2', parentUuid: 'ta1', isSidechain: true, agentId: 'aid_a', timestamp: '2026-01-01T00:00:06Z', sessionId: 'S3', __asfMeta: { toolUseId: 'A' }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'A reply' }] } },
]
const cr = normalizeTranscriptSession('S3', cross)
const aEvt = cr.events.find((e) => e.toolUseId === 'A')
const bEvt = cr.events.find((e) => e.toolUseId === 'B')
const aReply = cr.events.find((e) => e.parentEventId === aEvt.id && e.type === 'response')
const bReply = cr.events.find((e) => e.parentEventId === bEvt.id && e.type === 'response')
check(!!aReply && aReply.text === 'A reply', 'thread A bound by toolUseId, not prompt-text')
check(!!bReply && bReply.text === 'B reply', 'thread B bound by toolUseId, not prompt-text')

console.log('agentType promotion from meta sidecar without toolUseId')
// Real-world meta files often carry only { agentType } (no toolUseId). The
// parent tool_use also lacks subagent_type. Correlation has to fall through to
// prompt match, then agentType is promoted onto the parent so the UI chip
// renders. Regression guard for the meta-without-toolUseId path.
const noTuid = [
  { type: 'assistant', uuid: 'an1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Sn', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tu_n', name: 'Agent', input: { prompt: 'go investigate' } }] } },
  { type: 'user', uuid: 'sn1', parentUuid: null, isSidechain: true, agentId: 'aid_n', timestamp: '2026-01-01T00:00:02Z', sessionId: 'Sn', __asfMeta: { agentType: 'Explore', toolUseId: null }, message: { role: 'user', content: 'go investigate' } },
  { type: 'assistant', uuid: 'sn2', parentUuid: 'sn1', isSidechain: true, agentId: 'aid_n', timestamp: '2026-01-01T00:00:03Z', sessionId: 'Sn', __asfMeta: { agentType: 'Explore', toolUseId: null }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'found it' }] } },
]
const nt2 = normalizeTranscriptSession('Sn', noTuid)
const nAgent = nt2.events.find((e) => e.type === 'agent' && e.toolName === 'Agent')
check(nAgent && nAgent.agentType === 'Explore', 'agentType promoted from meta when toolUseId is absent (prompt-match correlation)')

console.log('Unattached agents diagnostic')
const lonely = [
  { type: 'assistant', uuid: 'al1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'S4', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'lonely', name: 'Agent', input: { subagent_type: 'x', prompt: 'p' } }] } },
]
const ln = normalizeTranscriptSession('S4', lonely)
check(ln.meta.unattachedAgents === 1, 'Agent call with no sidecar is reported as unattachedAgents=1')

console.log('New v2.x record types surface as SYSTEM events (no silent drops)')
const newTypes = [
  { type: 'attachment', uuid: 'at1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'S5', attachment: { type: 'deferred_tools_delta', addedNames: ['ToolX', 'ToolY'] } },
  { type: 'mode', sessionId: 'S5', mode: 'normal' },
  { type: 'permission-mode', sessionId: 'S5', permissionMode: 'auto' },
  { type: 'agent-setting', sessionId: 'S5', agentSetting: 'claude' },
  { type: 'last-prompt', sessionId: 'S5', lastPrompt: 'do the thing', leafUuid: 'lu1' },
  { type: 'queue-operation', timestamp: '2026-01-01T00:00:02Z', sessionId: 'S5', operation: 'enqueue', content: '<task>info</task>' },
  { type: 'file-history-snapshot', sessionId: 'S5', messageId: 'm1', snapshot: { trackedFileBackups: { 'a.txt': 1, 'b.txt': 1 } } },
  // Catch-all: a future record type the parser has never seen. Must not be dropped.
  { type: 'some-future-thing', sessionId: 'S5', payload: 'forensically important' },
  // Need at least one user prompt so the session produces events.length > 0 in
  // the worker; normalize itself does not require one.
  { type: 'user', uuid: 'u5', timestamp: '2026-01-01T00:00:00Z', sessionId: 'S5', message: { role: 'user', content: 'go' } },
]
const nt = normalizeTranscriptSession('S5', newTypes)
const sys = nt.events.filter((e) => e.type === 'system')
const subtypes = new Set(sys.map((e) => e.subtype))
for (const sub of ['attachment', 'mode', 'permission-mode', 'agent-setting', 'last-prompt', 'queue-operation', 'file-history-snapshot', 'some-future-thing']) {
  check(subtypes.has(sub), `record type "${sub}" emitted as SYSTEM event`)
}
const att = sys.find((e) => e.subtype === 'attachment')
check(att.text.includes('ToolX') && att.text.includes('ToolY'), 'attachment text summarizes deferred_tools_delta payload')
const future = sys.find((e) => e.subtype === 'some-future-thing')
check(future.text.includes('forensically important'), 'catch-all carries the unknown-type payload verbatim')

console.log('Zero-event discriminator (worker skip invariant)')
// The worker drops buckets that emit 0 events AND carry no unpairedResults, to keep
// non-transcript junk (MCP/cache .jsonl) out of the picker. Pin the invariant the
// skip relies on: typeless junk → 0 events; any real record type → >= 1 event.
const junkOnly = normalizeTranscriptSession('SJ', [
  { uuid: 'j1', sessionId: 'SJ', foo: 'bar', timestamp: '2026-01-01T00:00:00Z' }, // no `type` field
  { uuid: 'j2', sessionId: 'SJ', level: 'debug', msg: 'mcp log line' },
])
check(junkOnly.events.length === 0, 'typeless records (MCP/cache junk) emit zero events → skippable')
check(junkOnly.meta.unpairedResults === undefined, 'typeless junk carries no unpairedResults → safe to drop')
// Counter-case: a session whose ONLY record is a file-history-snapshot still emits a
// SYSTEM event, so it is never a zero-event bucket and is never wrongly skipped.
const fhsOnly = normalizeTranscriptSession('SF', [
  { type: 'file-history-snapshot', sessionId: 'SF', messageId: 'm1', snapshot: { trackedFileBackups: { 'a.txt': 1 } } },
])
check(fhsOnly.events.length >= 1, 'file-history-snapshot-only session emits a SYSTEM event (never wrongly skipped)')

console.log('Attachment.type real-data shape coverage')
// One fixture per real-data shape. Each must produce a meaningful one-line
// summary; falling to the generic JSON dump for a known shape would be a
// regression (forensic info lost in a blob of keys).
function attachEvent(att) {
  const recs = [
    { type: 'user', uuid: 'pu', timestamp: '2026-01-01T00:00:00Z', sessionId: 'Sa', message: { role: 'user', content: 'go' } },
    { type: 'attachment', uuid: 'a1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Sa', attachment: att },
  ]
  return normalizeTranscriptSession('Sa', recs).events.find((e) => e.subtype === 'attachment')
}
const aLD = attachEvent({ type: 'agent_listing_delta', addedTypes: ['ctf-solver', 'Explore'], removedTypes: [], isInitial: true })
check(aLD.text.includes('agent_listing_delta') && aLD.text.includes('ctf-solver') && aLD.text.includes('Explore'), 'agent_listing_delta lists addedTypes')
const sL = attachEvent({ type: 'skill_listing', skillCount: 2, names: ['ctf-crypto', 'verify'], isInitial: true })
check(sL.text.includes('2 skills') && sL.text.includes('ctf-crypto') && sL.text.includes('verify'), 'skill_listing shows count + names')
const aF = attachEvent({ type: 'file', filename: '/p/AGENTS.md', displayPath: 'AGENTS.md', content: { file: { content: 'hello world' } } })
check(aF.text.includes('AGENTS.md') && aF.text.includes('11 chars'), 'file attachment shows displayPath and content size')
const aTR = attachEvent({ type: 'task_reminder', itemCount: 0, content: [] })
check(aTR.text.includes('empty'), 'empty task_reminder summarizes cleanly')
const aAM = attachEvent({ type: 'auto_mode' })
check(aAM.text === 'auto_mode', 'auto_mode is a presence-only marker')

console.log('threadChildCount is stamped on parent (no per-render O(n) scan needed)')
check(typeof v2Agent.threadChildCount === 'number' && v2Agent.threadChildCount > 0, 'Agent parent carries threadChildCount > 0 when correlated')
check(ln.events[0].threadChildCount === 0, 'Agent parent carries threadChildCount = 0 when no thread loaded')

console.log('Per-file sessionId fallback — sessionId-less records bucket with siblings')
// Mirrors what the worker does for file-history-snapshot records (which lack
// sessionId in real captures): once the worker injects sessionId, normalize
// produces events keyed under the right session, not __unknown__.
const fileBucket = [
  { type: 'user', uuid: 'fb1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Sf', message: { role: 'user', content: 'go' } },
  // Worker fills in sessionId before bucketing; simulate that here.
  { type: 'file-history-snapshot', sessionId: 'Sf', messageId: 'mid', snapshot: { trackedFileBackups: {} } },
]
const fb = normalizeTranscriptSession('Sf', fileBucket)
check(fb.events.some((e) => e.subtype === 'file-history-snapshot'), 'file-history-snapshot kept under its inferred session')

console.log('Case file v1 -> v2 migration')
// Verify both depth-1 (the common case) and depth-2+ nesting (defensive) get
// flattened to a single linear list with parentEventId stamped.
const { readCaseFile } = await import('../src/lib/caseFile.js')
async function migrateText(obj) {
  const blob = JSON.stringify(obj)
  const file = { name: 'case.json', text: async () => blob, stream: () => null }
  return await readCaseFile(file)
}
const v1Case = {
  schemaVersion: 1,
  sessions: [{
    meta: { sessionId: 'M' },
    events: [
      { id: 'M:0', type: 'tool', toolName: 'Task', sessionId: 'M', thread: [
        { id: 'M:1', type: 'prompt', sessionId: 'M', text: 'child of M:0' },
        // depth-2 nested: a child that itself has .thread (no current Claude
        // Code feature emits this, but the migration must handle it defensively).
        { id: 'M:2', type: 'tool', toolName: 'Task', sessionId: 'M', thread: [
          { id: 'M:3', type: 'response', sessionId: 'M', text: 'grandchild' },
        ] },
      ] },
      { id: 'M:4', type: 'response', sessionId: 'M', text: 'after' },
    ],
  }],
}
const migrated = await migrateText(v1Case)
check(migrated.schemaVersion === 3, 'v1 case file chains all the way to v3 in one readCaseFile call')
const flat = migrated.sessions[0].events
check(flat.length === 5, 'all events spliced into one flat list')
check(flat[1].parentEventId === 'M:0' && flat[1].depth === 1, 'depth-1 child stamped')
check(flat[2].parentEventId === 'M:0' && flat[2].depth === 1, 'nested-thread parent kept at depth 1')
// Depth is clamped to 1 for any nested level so migrated and live-ingested
// shapes are identical (the live flattenThreads only ever produces depth: 1).
check(flat[3].parentEventId === 'M:2' && flat[3].depth === 1, 'grandchild flattened with depth clamped to 1 (matches live ingest)')
check(!flat.some((e) => Array.isArray(e.thread)), 'no .thread fields remain after migration')
// Without threadChildCount on the parent the EventBox would render "No
// sub-agent transcript loaded" even though children are right there in the
// flat array — verified regression in the previous build, now stamped.
const m0 = flat.find((e) => e.id === 'M:0')
const m2 = flat.find((e) => e.id === 'M:2')
check(m0 && m0.threadChildCount === 2, 'migrated parent gets threadChildCount stamped (was missing → silent UI break)')
check(m2 && m2.threadChildCount === 1, 'nested parent also gets threadChildCount stamped')

const garbage = { schemaVersion: 0, sessions: [{ meta: { sessionId: 'X' }, events: [{ id: 'X:0', type: 'prompt' }] }] }
const migrated0 = await migrateText(garbage)
check(migrated0.schemaVersion === 0, 'schemaVersion=0 is not silently coerced to current')

console.log('Mixed correlated/uncorrelated Agents in one session')
// Two Agent calls in the same session: the first gets a sidecar thread, the
// second is orphan. Verify threadChildCount is stamped on BOTH parents (>0 and
// 0 respectively) and unattachedAgents tallies the orphan.
const mixed = [
  { type: 'assistant', uuid: 'mx1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Smx', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tu_ok', name: 'Agent', input: { subagent_type: 'a', prompt: 'p1' } }] } },
  { type: 'assistant', uuid: 'mx2', timestamp: '2026-01-01T00:00:02Z', sessionId: 'Smx', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tu_orph', name: 'Agent', input: { subagent_type: 'b', prompt: 'p2' } }] } },
  // Sidecar for tu_ok only
  { type: 'user', uuid: 'mxs1', parentUuid: null, isSidechain: true, agentId: 'aid_ok', timestamp: '2026-01-01T00:00:03Z', sessionId: 'Smx', __asfMeta: { toolUseId: 'tu_ok', agentType: 'a' }, message: { role: 'user', content: 'p1' } },
  { type: 'assistant', uuid: 'mxs2', parentUuid: 'mxs1', isSidechain: true, agentId: 'aid_ok', timestamp: '2026-01-01T00:00:04Z', sessionId: 'Smx', __asfMeta: { toolUseId: 'tu_ok', agentType: 'a' }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'reply' }] } },
]
const mx = normalizeTranscriptSession('Smx', mixed)
const mxOk = mx.events.find((e) => e.toolUseId === 'tu_ok')
const mxOrph = mx.events.find((e) => e.toolUseId === 'tu_orph')
check(mxOk.threadChildCount > 0, 'correlated Agent gets threadChildCount > 0')
check(mxOrph.threadChildCount === 0, 'orphan Agent gets threadChildCount === 0 (renders "no transcript" hint)')
check(mx.meta.unattachedAgents === 1, 'orphan Agent counted in unattachedAgents tally')
check(mx.meta.unattachedThreads === 0, 'no orphan threads')

console.log('Agent is a first-class event type, distinct from TOOL')
// Mixed-tool fixture: one Bash tool_use, one Agent tool_use, one Task tool_use.
// Verify type assignment: Bash → 'tool', Agent/Task → 'agent'.
const typeMix = [
  { type: 'user', uuid: 'tm0', timestamp: '2026-01-01T00:00:00Z', sessionId: 'Stm', message: { role: 'user', content: 'go' } },
  { type: 'assistant', uuid: 'tm1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'Stm', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } }] } },
  { type: 'assistant', uuid: 'tm2', timestamp: '2026-01-01T00:00:02Z', sessionId: 'Stm', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'ag', name: 'Agent', input: { subagent_type: 'x', prompt: 'p' } }] } },
  { type: 'assistant', uuid: 'tm3', timestamp: '2026-01-01T00:00:03Z', sessionId: 'Stm', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'ta', name: 'Task', input: { subagent_type: 'y', prompt: 'q' } }] } },
]
const tm = normalizeTranscriptSession('Stm', typeMix)
const bashEvt = tm.events.find((e) => e.toolName === 'Bash')
const agentEvt = tm.events.find((e) => e.toolName === 'Agent')
const taskEvt = tm.events.find((e) => e.toolName === 'Task')
check(bashEvt.type === 'tool', 'Bash tool_use stays type:tool')
check(agentEvt.type === 'agent', 'Agent tool_use becomes type:agent')
check(taskEvt.type === 'agent', 'legacy Task tool_use also becomes type:agent')

console.log('Tool histogram + perType exclude Agent from tools')
// computeMeta gates the toolHistogram on type===TOOL, so Agent calls now drop
// out of it and surface in perType under their own key.
check(tm.meta.toolHistogram.Bash === 1, 'Bash counted in toolHistogram')
check(tm.meta.toolHistogram.Agent === undefined, 'Agent not counted in toolHistogram')
check(tm.meta.toolHistogram.Task === undefined, 'Task not counted in toolHistogram')
check(tm.meta.perType.tool === 1, 'perType.tool counts only generic tools (Bash)')
check(tm.meta.perType.agent === 2, 'perType.agent counts both Agent and Task calls')

console.log('Case file v2 -> v3 migration (Agent type rewrite)')
const v2Case = {
  schemaVersion: 2,
  sessions: [{
    meta: { sessionId: 'CV' },
    events: [
      { id: 'CV:0', type: 'tool', toolName: 'Bash', sessionId: 'CV' },
      { id: 'CV:1', type: 'tool', toolName: 'Agent', sessionId: 'CV' },
      { id: 'CV:2', type: 'tool', toolName: 'Task', sessionId: 'CV' },
      { id: 'CV:3', type: 'tool', toolName: 'Edit', sessionId: 'CV' },
    ],
  }],
}
const v2Migrated = await migrateText(v2Case)
check(v2Migrated.schemaVersion === 3, 'v2 case file bumped to v3 on load')
const evs = v2Migrated.sessions[0].events
check(evs[0].type === 'tool', 'Bash event preserved as type:tool')
check(evs[1].type === 'agent', 'Agent event migrated to type:agent')
check(evs[2].type === 'agent', 'Task event migrated to type:agent')
check(evs[3].type === 'tool', 'Edit event preserved as type:tool')

// Idempotence: running v2->v3 on an already-v3 case is a no-op.
const v3Case = {
  schemaVersion: 3,
  sessions: [{ meta: { sessionId: 'CW' }, events: [{ id: 'CW:0', type: 'agent', toolName: 'Agent', sessionId: 'CW' }] }],
}
const v3Reloaded = await migrateText(v3Case)
check(v3Reloaded.schemaVersion === 3 && v3Reloaded.sessions[0].events[0].type === 'agent', 'v3 case file passes through unchanged')

console.log('Case file v2 -> v3: stale meta is recomputed (RC-B)')
// v2 case files saved by the previous build have meta.toolHistogram still
// containing Agent/Task (stamped when Agent was a TOOL). Without recompute,
// the reopened session shows wrong numbers in SessionPicker + MetadataPanel.
const v2MetaStale = {
  schemaVersion: 2,
  sessions: [{
    meta: {
      sessionId: 'SM',
      kind: 'transcript',
      slug: 'preserve-me',
      project: '/keep',
      // STALE: histogram includes Agent (this is what an old v2 build saved).
      toolHistogram: { Bash: 5, Agent: 2, Task: 1 },
      perType: { tool: 8, prompt: 1, response: 1 },
      eventCount: 10,
    },
    events: [
      { id: 'SM:0', type: 'prompt', sessionId: 'SM', text: 'go', ts: 1000 },
      { id: 'SM:1', type: 'tool', toolName: 'Bash', sessionId: 'SM', ts: 1001 },
      { id: 'SM:2', type: 'tool', toolName: 'Bash', sessionId: 'SM', ts: 1002 },
      { id: 'SM:3', type: 'tool', toolName: 'Bash', sessionId: 'SM', ts: 1003 },
      { id: 'SM:4', type: 'tool', toolName: 'Bash', sessionId: 'SM', ts: 1004 },
      { id: 'SM:5', type: 'tool', toolName: 'Bash', sessionId: 'SM', ts: 1005 },
      { id: 'SM:6', type: 'tool', toolName: 'Agent', sessionId: 'SM', threadChildCount: 3, ts: 1006 },
      { id: 'SM:7', type: 'tool', toolName: 'Agent', sessionId: 'SM', threadChildCount: 0, ts: 1007 },
      { id: 'SM:8', type: 'tool', toolName: 'Task', sessionId: 'SM', threadChildCount: 0, ts: 1008 },
      { id: 'SM:9', type: 'response', sessionId: 'SM', ts: 1009 },
    ],
  }],
}
const v2RefreshedMeta = (await migrateText(v2MetaStale)).sessions[0].meta
check(v2RefreshedMeta.slug === 'preserve-me', 'record-derived meta fields preserved through migration')
check(v2RefreshedMeta.toolHistogram.Bash === 5, 'toolHistogram still counts Bash correctly')
check(v2RefreshedMeta.toolHistogram.Agent === undefined, 'toolHistogram NO LONGER contains Agent after recompute')
check(v2RefreshedMeta.toolHistogram.Task === undefined, 'toolHistogram NO LONGER contains Task after recompute')
check(v2RefreshedMeta.perType.tool === 5, 'perType.tool recomputed to exclude Agent/Task')
check(v2RefreshedMeta.perType.agent === 3, 'perType.agent recomputed (2 Agent + 1 Task)')
check(v2RefreshedMeta.unattachedAgents === 2, 'unattachedAgents recomputed (SM:7 + SM:8 have threadChildCount === 0)')

console.log('Always-on normalizeAgentTypes sweep heals stray v3 corruption (RC-G)')
// A v3-marked case file that somehow shipped with stray type:'tool' + Agent
// events (hand-edit, preview-build bug). The unconditional sweep should heal it.
const v3Corrupt = {
  schemaVersion: 3,
  sessions: [{
    meta: { sessionId: 'CC', toolHistogram: { Agent: 1, Bash: 1 }, perType: { tool: 2 } },
    events: [
      { id: 'CC:0', type: 'tool', toolName: 'Bash', sessionId: 'CC' },
      { id: 'CC:1', type: 'tool', toolName: 'Agent', sessionId: 'CC' }, // stray
    ],
  }],
}
const v3Healed = await migrateText(v3Corrupt)
check(v3Healed.sessions[0].events[1].type === 'agent', 'stray type:tool+Agent in v3 is rewritten to type:agent')
check(v3Healed.sessions[0].meta.toolHistogram.Agent === undefined, 'meta refreshed even when only the always-on sweep ran (no version migration)')
check(v3Healed.sessions[0].meta.perType.agent === 1, 'perType.agent populated by the sweep-triggered refresh')

console.log('migrateV1toV2 cycle guard (RC-F)')
// Cyclic v1 case file: e.thread points back up the tree. Without the guard,
// flattenLegacyThreads would recurse forever and blow the stack.
const cyclic = { id: 'CY:0', type: 'tool', toolName: 'Task', sessionId: 'CY' }
cyclic.thread = [cyclic] // self-reference
const v1Cyclic = { schemaVersion: 1, sessions: [{ meta: { sessionId: 'CY' }, events: [cyclic] }] }
let cyclicCaught = false
try {
  const out = await migrateText(v1Cyclic)
  cyclicCaught = out.sessions[0].events.length < 100 // bounded — didn't recurse forever
} catch (e) {
  cyclicCaught = !/Maximum call stack|too much recursion/i.test(e.message)
}
check(cyclicCaught, 'cyclic v1 .thread does not blow the stack')

console.log('flattenThreads stamps isLastInThread on the final spliced child (RC-H)')
// RC-H regression guard: the bar overlay in EventBox uses this flag to clamp
// its bottom overhang. Without the stamp, the bar dangles past the last child
// of an expanded thread.
const lastInThread = leg.events.filter((e) => e.parentEventId === legTask.id)
check(lastInThread[lastInThread.length - 1].isLastInThread === true, 'final child carries isLastInThread')
check(lastInThread.slice(0, -1).every((e) => !e.isLastInThread), 'non-final children do NOT carry isLastInThread')

console.log('typeCollapsed split — AGENT events stay visible when typeCollapsed.tool=true (RC-A contract)')
// Proves the type-collapse split: collapsing TOOL does NOT collapse AGENT.
// Pinia setup — shared with the Event id collision test below.
const { createPinia, setActivePinia } = await import('pinia')
setActivePinia(createPinia())
const { useUiStore } = await import('../src/stores/ui.js')
const uiStore = useUiStore()
uiStore.collapseAllType('tool', true)
check(uiStore.isCollapsed({ type: 'tool', id: 'x' }) === true, 'tool events collapse when typeCollapsed.tool=true')
check(uiStore.isCollapsed({ type: 'agent', id: 'x' }) === false, 'AGENT events stay visible when only TOOL is collapsed')
uiStore.collapseAllType('tool', false)
uiStore.collapseAllType('agent', true)
check(uiStore.isCollapsed({ type: 'agent', id: 'x' }) === true, 'AGENT events collapse independently via typeCollapsed.agent')
check(uiStore.isCollapsed({ type: 'tool', id: 'x' }) === false, 'TOOL events stay visible when only AGENT is collapsed')

console.log('Shared unattached tooltip helper (RC-I)')
const { unattachedTotal, unattachedTooltip, unattachedLabel } = await import('../src/lib/unattached.js')
check(unattachedTotal({ unattachedAgents: 2, unattachedThreads: 3 }) === 5, 'unattachedTotal sums both counters')
check(unattachedTotal({}) === 0, 'unattachedTotal handles missing fields')
check(unattachedTotal(null) === 0, 'unattachedTotal handles null meta')
check(unattachedLabel({ unattachedAgents: 1 }).includes('1 transcript'), 'unattachedLabel singular')
check(unattachedLabel({ unattachedAgents: 2 }).includes('2 transcripts'), 'unattachedLabel plural')
check(unattachedTooltip({ unattachedAgents: 1, unattachedThreads: 0 }).includes('subagents/ folder'), 'agent-only tooltip points the analyst at the subagents folder')
check(unattachedTooltip({ unattachedAgents: 0, unattachedThreads: 1 }).includes('orphan'), 'thread-only tooltip frames the data as orphan-in-timeline (not missing)')
check(unattachedTooltip({ unattachedAgents: 1, unattachedThreads: 1 }).includes(';'), 'both-positive tooltip joins both clauses')
check(unattachedTooltip({ unattachedAgents: 0, unattachedThreads: 4, mainFileMissing: true }).includes('main'), 'mainFileMissing tooltip mentions the missing main transcript')

console.log('LEFT_OFFSET_TYPES centralizes prompt + agent layout (RC-C)')
const { LEFT_OFFSET_TYPES } = await import('../src/lib/constants.js')
check(LEFT_OFFSET_TYPES.has('prompt') && LEFT_OFFSET_TYPES.has('agent'), 'LEFT_OFFSET_TYPES contains prompt + agent')
check(!LEFT_OFFSET_TYPES.has('tool') && !LEFT_OFFSET_TYPES.has('response'), 'LEFT_OFFSET_TYPES excludes centered types')

console.log('deriveMetaFromEvents helper exported and produces same shape as live ingest (RC-B)')
const { deriveMetaFromEvents } = await import('../src/lib/normalize.js')
const derivedShape = deriveMetaFromEvents([
  { type: 'prompt', text: 'first', ts: 100, model: 'm1' },
  { type: 'tool', toolName: 'Bash', ts: 200 },
  { type: 'agent', toolName: 'Agent', ts: 300 },
])
check(derivedShape.toolHistogram.Bash === 1 && derivedShape.toolHistogram.Agent === undefined, 'derived toolHistogram excludes Agent')
check(derivedShape.perType.agent === 1 && derivedShape.perType.tool === 1, 'derived perType splits agent and tool')
check(derivedShape.eventCount === 3 && derivedShape.firstPrompt === 'first', 'derived counts and firstPrompt populated')
check(derivedShape.startTs === 100 && derivedShape.endTs === 300, 'derived span computed')

console.log('Orphan sub-agent transcripts synthesize as visible Agent events (RC-M/N)')
// Session with a main file (1 user prompt) AND a sidechain group with no
// parent Agent call. Today the sidechain would be dropped; the new behavior
// synthesizes a synthetic Agent event with isOrphan=true so the analyst can
// see it in the timeline. The thread's events splice as children.
const orphanFix = [
  { type: 'user', uuid: 'op_u1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'SO', message: { role: 'user', content: 'hi' } },
  // No Agent tool_use in main → the sidechain group below is orphan.
  { type: 'user', uuid: 'op_s1', parentUuid: null, isSidechain: true, agentId: 'aid_orph', timestamp: '2026-01-01T00:00:01Z', sessionId: 'SO', message: { role: 'user', content: 'orphan content' } },
  { type: 'assistant', uuid: 'op_s2', parentUuid: 'op_s1', isSidechain: true, agentId: 'aid_orph', timestamp: '2026-01-01T00:00:02Z', sessionId: 'SO', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'orphan reply' }] } },
]
const orphanOut = normalizeTranscriptSession('SO', orphanFix)
const orphAg = orphanOut.events.find((e) => e.isOrphan)
check(!!orphAg && orphAg.type === 'agent', 'synthetic orphan event has type:agent')
check(orphAg.orphanReason === 'orphan', 'plain orphan classified as "orphan"')
check(orphAg.threadChildCount === 2, 'orphan threadChildCount matches its children')
check(orphanOut.events.filter((e) => e.parentEventId === orphAg.id).length === 2, 'orphan children spliced with parentEventId')
check(orphanOut.meta.unattachedThreads === 1, 'unattachedThreads counter still tallies the orphan')

console.log('Auto-compaction snapshots labeled compaction (RC-M)')
// agentId starting `acompact-` is Claude Code's internal auto-summarization
// — must be labeled as compaction, not generic orphan.
const compactFix = [
  { type: 'user', uuid: 'cp_u1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'SC', message: { role: 'user', content: 'go' } },
  { type: 'user', uuid: 'cp_s1', parentUuid: null, isSidechain: true, agentId: 'acompact-abc123', timestamp: '2026-01-01T00:00:01Z', sessionId: 'SC', message: { role: 'user', content: 'pre-compaction message' } },
  // compact_boundary record with metadata — the synthetic event should extract it.
  { type: 'system', subtype: 'compact_boundary', uuid: 'cp_s2', parentUuid: null, logicalParentUuid: 'cp_s1', isSidechain: true, agentId: 'acompact-abc123', timestamp: '2026-01-01T00:00:02Z', sessionId: 'SC', content: 'compaction occurred', compactMetadata: { trigger: 'auto', preTokens: 167727, durationMs: 12700, preservedSegment: { headUuid: 'h', anchorUuid: 'a', tailUuid: 't' } } },
]
const compactOut = normalizeTranscriptSession('SC', compactFix)
const cAg = compactOut.events.find((e) => e.isOrphan)
check(!!cAg && cAg.orphanReason === 'compaction', 'acompact-* agentId labels as compaction')
check(cAg.compactionContext && cAg.compactionContext.preTokens === 167727, 'compactMetadata extracted onto compactionContext')
check(cAg.compactionContext.trigger === 'auto', 'compactMetadata.trigger preserved')
check(cAg.compactionContext.preservedSegment && cAg.compactionContext.preservedSegment.headUuid === 'h', 'preservedSegment slim-extracted')

console.log('Synthetic orphan placed chronologically by first child ts (RC-M)')
// Two main events bracketing the orphan's timestamp. The synthetic orphan box
// should appear BETWEEN them in the events array.
const placeFix = [
  { type: 'user', uuid: 'pl_u1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'SP', message: { role: 'user', content: 'before' } },
  // Orphan has children whose first ts is 00:00:05 — between the two main events.
  { type: 'user', uuid: 'pl_s1', parentUuid: null, isSidechain: true, agentId: 'aid_pl', timestamp: '2026-01-01T00:00:05Z', sessionId: 'SP', message: { role: 'user', content: 'orphan content' } },
  // Second main event at 00:00:10 (after the orphan's children).
  { type: 'user', uuid: 'pl_u2', timestamp: '2026-01-01T00:00:10Z', sessionId: 'SP', message: { role: 'user', content: 'after' } },
]
const placeOut = normalizeTranscriptSession('SP', placeFix)
const ids = placeOut.events.map((e) => ({ id: e.id, ts: e.ts, isOrphan: !!e.isOrphan, parent: e.parentEventId }))
const orphIdx = ids.findIndex((x) => x.isOrphan)
const beforeIdx = ids.findIndex((x) => x.id.endsWith('#p') && x.ts === Date.parse('2026-01-01T00:00:00Z'))
const afterIdx = ids.findIndex((x) => x.id.endsWith('#p') && x.ts === Date.parse('2026-01-01T00:00:10Z'))
check(beforeIdx >= 0 && afterIdx >= 0 && orphIdx >= 0, 'all three top-level events present')
check(beforeIdx < orphIdx && orphIdx < afterIdx, 'synthetic orphan inserted chronologically between main events')

console.log('Sidecars-only session: mainFileMissing + still visible (RC-N/O)')
// Only sidechain records — no main file. Old behavior: worker skipped the
// session (events.length === 0). New behavior: synthetic orphan boxes
// populate events, and meta.mainFileMissing flags the partial-data state.
const sidecarsOnly = [
  { type: 'user', uuid: 'so_s1', parentUuid: null, isSidechain: true, agentId: 'acompact-only1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'SS', message: { role: 'user', content: 'a' } },
  { type: 'assistant', uuid: 'so_s2', parentUuid: 'so_s1', isSidechain: true, agentId: 'acompact-only1', timestamp: '2026-01-01T00:00:02Z', sessionId: 'SS', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'b' }] } },
]
const soOut = normalizeTranscriptSession('SS', sidecarsOnly)
check(soOut.meta.mainFileMissing === true, 'mainFileMissing flagged when no non-sidechain records')
check(soOut.events.some((e) => e.isOrphan), 'sidecars-only session still produces synthetic orphan event(s)')
check(soOut.events.filter((e) => e.parentEventId).length === 2, 'sidechain content spliced as children of synthetic orphan')

console.log('Mixed real Agent + orphan thread: regression guard (RC-M)')
// A session with one correlated Agent (real) AND one orphan thread. Both
// should be visible; real Agent's children attach via correlation, orphan's
// children attach via synthesis. No double-rendering.
const mixedFix = [
  { type: 'assistant', uuid: 'mr_a1', timestamp: '2026-01-01T00:00:01Z', sessionId: 'SR', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tu_real', name: 'Agent', input: { subagent_type: 'x', prompt: 'real prompt' } }] } },
  // Sidecar matching tu_real (correlates).
  { type: 'user', uuid: 'mr_s1', parentUuid: null, isSidechain: true, agentId: 'aid_real', timestamp: '2026-01-01T00:00:02Z', sessionId: 'SR', __asfMeta: { toolUseId: 'tu_real', agentType: 'x' }, message: { role: 'user', content: 'real prompt' } },
  // Orphan group (no matching parent).
  { type: 'user', uuid: 'mr_o1', parentUuid: null, isSidechain: true, agentId: 'acompact-mix', timestamp: '2026-01-01T00:00:03Z', sessionId: 'SR', message: { role: 'user', content: 'orphan' } },
]
const mixedOut = normalizeTranscriptSession('SR', mixedFix)
const realAgent = mixedOut.events.find((e) => e.type === 'agent' && !e.isOrphan)
const orphanAgent = mixedOut.events.find((e) => e.type === 'agent' && e.isOrphan)
check(!!realAgent && realAgent.toolUseId === 'tu_real' && realAgent.threadChildCount === 1, 'real Agent correlated normally alongside orphan')
check(!!orphanAgent && orphanAgent.orphanReason === 'compaction', 'orphan Agent synthesized alongside real Agent')
check(mixedOut.events.filter((e) => e.parentEventId === realAgent.id).length === 1, 'real Agent has its 1 child')
check(mixedOut.events.filter((e) => e.parentEventId === orphanAgent.id).length === 1, 'orphan Agent has its 1 child')
check(mixedOut.meta.unattachedThreads === 1, 'unattachedThreads counts only the orphan, not the real Agent')

console.log('Event id collision detection (events store)')
// Reuses the pinia instance set up by the typeCollapsed test above.
const { useEventsStore } = await import('../src/stores/events.js')
const es = useEventsStore()
const warnings = []
const origWarn = console.warn
console.warn = (...args) => warnings.push(args.join(' '))
try {
  es.setEvents('S_a', [{ id: 'X:0#p', text: 'A' }])
  es.setEvents('S_b', [{ id: 'X:0#p', text: 'B' }]) // colliding id, different session
  check(warnings.some((m) => m.includes('event id collision')), 'cross-session id collision warns')
  const r = es.findEvent('X:0#p')
  check(r && r.sessionId === 'S_b' && r.event.text === 'B', 'last-loaded session wins on collision (documented behavior)')
} finally {
  console.warn = origWarn
}

console.log('File-name pattern helpers (worker boundary)')
check(LOG_EXT_RE.test('foo.jsonl') && LOG_EXT_RE.test('case.json.gz') && !LOG_EXT_RE.test('foo.txt'), 'LOG_EXT_RE allowlists jsonl/json/json.gz only')
const stem = AGENT_META_RE.exec('agent-abc123.meta.json')
check(stem && stem[1] === 'agent-abc123', 'AGENT_META_RE captures stem')
check(AGENT_JSONL_RE.test('agent-abc123.jsonl'), 'AGENT_JSONL_RE matches')
const tsess = TRANSCRIPT_SESSION_RE.exec('506bf691-afe3-469d-b1fe-dc4094380c3a.jsonl')
check(tsess && tsess[1] === '506bf691-afe3-469d-b1fe-dc4094380c3a', 'TRANSCRIPT_SESSION_RE recovers sessionId from filename')
// Basename normalization: drop walkers occasionally hand us path-prefixed
// names (webkitRelativePath, future browsers); basename() strips to leaf so the
// agent-*.jsonl regex still matches.
check(basename({ name: 'subagents/agent-abc.jsonl' }) === 'agent-abc.jsonl', 'basename strips POSIX path prefix')
check(basename({ name: 'subagents\\agent-abc.jsonl' }) === 'agent-abc.jsonl', 'basename strips Windows path prefix')
check(basename({ webkitRelativePath: 'proj/subagents/agent-abc.meta.json', name: 'agent-abc.meta.json' }) === 'agent-abc.meta.json', 'basename prefers webkitRelativePath')
check(AGENT_JSONL_RE.test(basename({ name: 'subagents/agent-x.jsonl' })), 'path-prefixed agent jsonl matches AGENT_JSONL_RE through basename')

// ---------------------------------------------------------------------------
// Merge engine — adding more logs to an already-loaded session (src/lib/merge.js)
// ---------------------------------------------------------------------------
console.log('Merge: decompose → compose roundtrip is structure-preserving')
// The merge core re-runs composeTranscript over a decomposed session. Merging an
// empty incoming must reproduce the session byte-for-byte in structure.
const rt = mergeSession(v2, { meta: { ...v2.meta }, events: [] })
check(rt.events.length === v2.events.length, 'roundtrip preserves event count')
const rtAgent = rt.events.find((e) => e.toolUseId === 'tu_v2')
check(rtAgent && rtAgent.threadChildCount === 2, 'roundtrip preserves thread structure (decompose→compose via the public path)')

// Fixtures: a parent Agent call in a main transcript, and a matching sidecar.
const agentMain = (sid, tuid, prompt, atype = 'solver') => ({
  type: 'assistant', uuid: `m_${tuid}`, timestamp: '2026-01-01T00:00:01Z', sessionId: sid,
  message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: tuid, name: 'Agent', input: { subagent_type: atype, prompt } }] },
})
const sidecar = (sid, aid, tuid, prompt, reply) => {
  const meta = { toolUseId: tuid, agentType: 'solver' }
  return [
    { type: 'user', uuid: `${aid}_u`, parentUuid: null, isSidechain: true, agentId: aid, timestamp: '2026-01-01T00:00:02Z', sessionId: sid, __asfMeta: meta, message: { role: 'user', content: prompt } },
    { type: 'assistant', uuid: `${aid}_a`, parentUuid: `${aid}_u`, isSidechain: true, agentId: aid, timestamp: '2026-01-01T00:00:03Z', sessionId: sid, __asfMeta: meta, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: reply }] } },
  ]
}

console.log('Merge: NEW sub-agent sidecar attaches to an existing childless parent')
const ex1 = normalizeTranscriptSession('M1', [agentMain('M1', 'tu1', 'solve forensics')])
check(ex1.meta.unattachedAgents === 1, 'precondition: parent loaded, sidecar missing (unattachedAgents=1)')
const parentId1 = ex1.events.find((e) => e.toolUseId === 'tu1').id
const in1 = normalizeTranscriptSession('M1', sidecar('M1', 'aid1', 'tu1', 'solve forensics', 'done'))
check(in1.meta.mainFileMissing === true, 'precondition: incoming is sidecar-only (orphan in isolation)')
const m1 = mergeSession(ex1, in1)
const p1 = m1.events.find((e) => e.id === parentId1)
check(!!p1, 'existing parent event id preserved across merge (flags survive)')
check(p1.threadChildCount === 2, 'sub-agent transcript attached to the existing parent (2 children)')
check(m1.meta.unattachedAgents === 0 && m1.meta.unattachedThreads === 0, 'diagnostics cleared after attach')
check(!m1.events.some((e) => e.isOrphan), 'no orphan synthesized once attached to real parent')
check(new Set(m1.events.map((e) => e.id)).size === m1.events.length, 'merged event ids are unique')

console.log('Merge: DUPLICATE sub-agent sidecar is idempotent')
const m1b = mergeSession(m1, in1)
check(m1b.events.length === m1.events.length, 'duplicate sidecar re-add adds no events')
check(m1b.events.find((e) => e.id === parentId1).threadChildCount === 2, 'no duplicate children on re-add')

console.log('Merge: ORPHAN sidecar, then DUPLICATE orphan')
const ex3 = normalizeTranscriptSession('M3', sidecar('M3', 'aid3', 'tuX', 'p', 'r'))
check(ex3.meta.mainFileMissing === true && ex3.events.some((e) => e.isOrphan), 'precondition: orphan-only session')
const orphanId3 = ex3.events.find((e) => e.isOrphan).id
const in3 = normalizeTranscriptSession('M3', sidecar('M3', 'aid3', 'tuX', 'p', 'r'))
const m3 = mergeSession(ex3, in3)
check(m3.events.filter((e) => e.isOrphan).length === 1, 'duplicate orphan deduped (still one orphan)')
check(m3.events.find((e) => e.isOrphan).id === orphanId3, 'orphan synthetic id stable across merge (flags survive)')
check(m3.meta.mainFileMissing === true, 'still sidecar-only after duplicate orphan merge')
check(new Set(m3.events.map((e) => e.id)).size === m3.events.length, 'orphan-merge ids unique')

console.log('Merge: DE-ORPHAN — add the main transcript for an existing orphan')
const ex4 = normalizeTranscriptSession('M4', sidecar('M4', 'aid4', 'tu4', 'solve', 'answer'))
const childIds4 = ex4.events.filter((e) => e.parentEventId).map((e) => e.id)
check(ex4.events.some((e) => e.isOrphan), 'precondition: orphan present')
const in4 = normalizeTranscriptSession('M4', [agentMain('M4', 'tu4', 'solve')])
const m4 = mergeSession(ex4, in4)
check(!m4.events.some((e) => e.isOrphan), 'orphan dissolved once the real parent is added')
const realParent4 = m4.events.find((e) => e.toolUseId === 'tu4' && !e.isOrphan)
check(!!realParent4 && realParent4.threadChildCount === 2, 'children rebound to the real parent')
check(m4.meta.unattachedAgents === 0 && m4.meta.unattachedThreads === 0, 'de-orphan clears diagnostics')
check(m4.meta.mainFileMissing === false, 'mainFileMissing cleared after main transcript added')
const childSet4 = new Set(m4.events.filter((e) => e.parentEventId).map((e) => e.id))
check(childIds4.every((id) => childSet4.has(id)), 'orphan children keep their ids after de-orphan (flags preserved)')

console.log('Merge: RESUMED sub-agent transcript gains its new tail')
const exR = normalizeTranscriptSession('M7', [agentMain('M7', 'tu7', 'go'), ...sidecar('M7', 'aid7', 'tu7', 'go', 'partial')])
const parentId7 = exR.events.find((e) => e.toolUseId === 'tu7').id
check(exR.events.find((e) => e.id === parentId7).threadChildCount === 2, 'precondition: parent has 2 children initially')
// A fuller sidecar for the same agentId (one extra assistant turn), dropped alone.
const extended7 = [
  { type: 'user', uuid: 'aid7_u', parentUuid: null, isSidechain: true, agentId: 'aid7', timestamp: '2026-01-01T00:00:02Z', sessionId: 'M7', __asfMeta: { toolUseId: 'tu7', agentType: 'solver' }, message: { role: 'user', content: 'go' } },
  { type: 'assistant', uuid: 'aid7_a', parentUuid: 'aid7_u', isSidechain: true, agentId: 'aid7', timestamp: '2026-01-01T00:00:03Z', sessionId: 'M7', __asfMeta: { toolUseId: 'tu7', agentType: 'solver' }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'partial' }] } },
  { type: 'assistant', uuid: 'aid7_a2', parentUuid: 'aid7_a', isSidechain: true, agentId: 'aid7', timestamp: '2026-01-01T00:00:04Z', sessionId: 'M7', __asfMeta: { toolUseId: 'tu7', agentType: 'solver' }, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'final answer' }] } },
]
const mR = mergeSession(exR, normalizeTranscriptSession('M7', extended7))
const p7 = mR.events.find((e) => e.id === parentId7)
check(p7.threadChildCount === 3, 'resumed sidecar: parent gains the new child (2 → 3)')
check(mR.events.filter((e) => e.parentEventId === parentId7 && e.text === 'final answer').length === 1, 'new sub-agent turn present exactly once')
check(!mR.events.some((e) => e.isOrphan), 'resumed sidecar correlates to existing parent (no orphan left over)')
check(new Set(mR.events.map((e) => e.id)).size === mR.events.length, 'resumed-sidecar merge ids unique')

console.log('Merge: DUPLICATE / RESUMED main transcript')
const base6 = [
  { type: 'user', uuid: 'r1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'M6', message: { role: 'user', content: 'first' } },
  { type: 'assistant', uuid: 'r2', timestamp: '2026-01-01T00:00:01Z', sessionId: 'M6', message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'reply one' }] } },
]
const ex6 = normalizeTranscriptSession('M6', base6.map((r) => ({ ...r })))
const promptId6 = ex6.events.find((e) => e.type === 'prompt').id
const resume6 = [...base6.map((r) => ({ ...r })), { type: 'user', uuid: 'r3', timestamp: '2026-01-01T00:00:02Z', sessionId: 'M6', message: { role: 'user', content: 'second' } }]
const in6 = normalizeTranscriptSession('M6', resume6)
const m6 = mergeSession(ex6, in6)
check(m6.events.some((e) => e.id === promptId6), 'resume: existing event id preserved')
check(m6.events.filter((e) => e.type === 'prompt').length === 2, 'resume: overlap deduped, new tail added (2 prompts not 3)')
check(m6.events.some((e) => e.text === 'second'), 'resume: the new prompt is present')
check(new Set(m6.events.map((e) => e.id)).size === m6.events.length, 'resume: merged ids unique')

console.log('Merge: codex rollout resume (flat append-merge by content)')
const cxBase = [
  { type: 'session_meta', timestamp: '2026-01-01T00:00:00Z', payload: { id: 'cm', cwd: '/r', cli_version: '1', model_provider: 'openai' } },
  { type: 'event_msg', timestamp: '2026-01-01T00:00:01Z', payload: { type: 'user_message', message: 'turn one' } },
]
const cxEx = normalizeCodexSession('cm', cxBase.map((r) => ({ ...r })))
const cxResume = [...cxBase.map((r) => ({ ...r })), { type: 'event_msg', timestamp: '2026-01-01T00:00:05Z', payload: { type: 'user_message', message: 'turn two' } }]
const cxIn = normalizeCodexSession('cm', cxResume)
const m8 = mergeSession(cxEx, cxIn)
check(m8.events.filter((e) => e.type === 'prompt').length === 2, 'codex resume: new prompt appended, overlap deduped')
check(m8.events.filter((e) => e.text === 'turn one').length === 1, 'codex resume: original prompt not duplicated')

console.log('Merge: history re-sorted by ts after merge')
const h9ex = normalizeHistorySession('H9', [{ display: 'later', timestamp: 2000, project: '/p' }])
const h9in = normalizeHistorySession('H9', [{ display: 'earlier', timestamp: 1000, project: '/p' }])
const m9 = mergeSession(h9ex, h9in)
check(m9.events.length === 2, 'history merge: both prompts present')
check(m9.events[0].text === 'earlier' && m9.events[1].text === 'later', 'history merge: re-sorted by ts ascending')

console.log('Merge: P1 distinct uuid-less system records survive a merge (no self-collapse)')
// permission-mode records carry no uuid and no timestamp, so two distinct ones
// share a content key. A merge must NOT collapse the existing session's own pair.
const sysRecs = [
  { type: 'user', uuid: 'su1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'P1', message: { role: 'user', content: 'hi' } },
  { type: 'permission-mode', sessionId: 'P1', permissionMode: 'acceptEdits' },
  { type: 'permission-mode', sessionId: 'P1', permissionMode: 'acceptEdits' },
]
const exP1 = normalizeTranscriptSession('P1', sysRecs)
check(exP1.events.filter((e) => e.subtype === 'permission-mode').length === 2, 'precondition: two distinct permission-mode events')
const mP1 = mergeSession(exP1, normalizeTranscriptSession('P1', sidecar('P1', 'aidP1', 'tuP1', 'p', 'r')))
check(mP1.events.filter((e) => e.subtype === 'permission-mode').length === 2, 'both permission-mode events preserved across merge')

console.log('Merge: P2 codex startTs (session_meta) preserved across merge')
const cxs = [
  { type: 'session_meta', timestamp: '2026-01-01T00:01:00Z', payload: { id: 'P2c', cwd: '/r', cli_version: '1', model_provider: 'openai', timestamp: '2026-01-01T00:00:00Z' } },
  { type: 'event_msg', timestamp: '2026-01-01T00:01:00Z', payload: { type: 'user_message', message: 'first' } },
]
const exP2 = normalizeCodexSession('P2c', cxs.map((r) => ({ ...r })))
const start0 = exP2.meta.startTs
check(start0 === Date.parse('2026-01-01T00:00:00Z'), 'precondition: startTs lowered to session_meta payload.timestamp')
const inP2 = normalizeCodexSession('P2c', [...cxs.map((r) => ({ ...r })), { type: 'event_msg', timestamp: '2026-01-01T00:05:00Z', payload: { type: 'user_message', message: 'second' } }])
const mP2 = mergeSession(exP2, inP2)
check(mP2.meta.startTs === start0, 'codex startTs not clobbered to the first event ts after merge')

console.log('Merge: P3 mainFileMissing is record-level, not event-level')
// A real main (non-sidechain) record that emits ZERO standalone events (only a
// tool_result) still means the main file is present — banner must stay off.
const p3 = normalizeTranscriptSession('P3', [
  { type: 'user', uuid: 'mr1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'P3', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'r' }] } },
  ...sidecar('P3', 'aidp3', 'tuNope', 'p', 'r'),
])
check(p3.events.some((e) => e.isOrphan), 'precondition: orphan sidecar present (threads > 0)')
check(p3.meta.mainFileMissing === false, 'main file present (zero standalone events) → mainFileMissing false')

console.log('Merge: incoming-internal distinct uuid-less records are NOT collapsed')
// Two distinct permission-mode records with identical content (no uuid, no ts)
// arriving in the same incoming batch must both survive — a combined ingest keeps
// both. (Regression for the incoming-side self-dedup data loss.)
const exDup = normalizeTranscriptSession('DUP', [{ type: 'user', uuid: 'd1', timestamp: '2026-01-01T00:00:00Z', sessionId: 'DUP', message: { role: 'user', content: 'go' } }])
const inDup = normalizeTranscriptSession('DUP', [
  { type: 'permission-mode', sessionId: 'DUP', permissionMode: 'plan' },
  { type: 'permission-mode', sessionId: 'DUP', permissionMode: 'plan' },
])
const mDup = mergeSession(exDup, inDup)
check(mDup.events.filter((e) => e.subtype === 'permission-mode').length === 2, 'two distinct uuid-less incoming records both preserved')
// And a true re-drop of the same batch must NOT keep growing them.
check(mergeSession(mDup, inDup).events.filter((e) => e.subtype === 'permission-mode').length === 2, 're-dropping the same batch does not duplicate (multiplicity dedup)')

console.log('Merge: de-orphan migrates analyst work via idRemap')
const exRm = normalizeTranscriptSession('RM', sidecar('RM', 'aidRM', 'tuRM', 'solve', 'answer'))
const orphanIdRm = exRm.events.find((e) => e.isOrphan).id
const inRm = normalizeTranscriptSession('RM', [agentMain('RM', 'tuRM', 'solve')])
const mRm = mergeSession(exRm, inRm)
check(mRm.idRemap instanceof Map && mRm.idRemap.has(orphanIdRm), 'idRemap contains the dissolved orphan id')
const realParentRm = mRm.events.find((e) => e.toolUseId === 'tuRM' && !e.isOrphan)
check(mRm.idRemap.get(orphanIdRm) === realParentRm.id, 'idRemap maps orphan id → real parent id')
// Store-side application (what integrateSession does): flag + note + expansion follow.
const { useFlagStore } = await import('../src/stores/flags.js')
const flStore = useFlagStore()
flStore.addOrUpdate({ sessionId: 'RM', eventId: orphanIdRm, color: '#e51400', note: 'the compaction I care about' })
uiStore.threadExpanded[orphanIdRm] = true
flStore.remapEventIds(mRm.idRemap)
uiStore.remapEventIds(mRm.idRemap)
check(!!flStore.getFlag(realParentRm.id) && flStore.getFlag(realParentRm.id).note === 'the compaction I care about', 'flag + note migrated from orphan to real parent')
check(!flStore.getFlag(orphanIdRm), 'no dangling flag left on the old orphan id')
check(uiStore.isThreadExpanded(realParentRm.id) === true, 'thread-expansion state migrated to the real parent')

console.log('Merge: duplicate-orphan re-add yields empty idRemap (orphan id stable)')
check(mergeSession(exRm, normalizeTranscriptSession('RM', sidecar('RM', 'aidRM', 'tuRM', 'solve', 'answer'))).idRemap.size === 0, 'no migration when the orphan stays an orphan')

console.log('Merge: indexed correlateThreads binds many toolUseId threads correctly')
const manyMain = []
const manySide = []
for (const id of ['x', 'y', 'z']) {
  manyMain.push(agentMain('MANY', 'tu_' + id, 'prompt ' + id))
  manySide.push(...sidecar('MANY', 'aid_' + id, 'tu_' + id, 'prompt ' + id, 'reply ' + id))
}
const many = normalizeTranscriptSession('MANY', [...manyMain, ...manySide])
check(many.meta.unattachedAgents === 0 && many.meta.unattachedThreads === 0, 'indexed correlation binds all three threads to their toolUseId parents')
for (const id of ['x', 'y', 'z']) {
  const a = many.events.find((e) => e.toolUseId === 'tu_' + id)
  const reply = many.events.find((e) => e.parentEventId === a.id && e.type === 'response')
  check(!!reply && reply.text === 'reply ' + id, `thread ${id} bound to the correct parent via the toolUseId index`)
}

console.log('Merge: tool_result paired across the ingest boundary (compaction-split tools)')
// A compaction snapshot can put a tool_use in one file and its tool_result in
// another; loaded as separate ingests they land in different buckets. normalize
// must preserve the unconsumed result and the merge must fold it in.
const resultOnly = [
  { type: 'user', uuid: 'bf0', timestamp: '2026-01-01T00:00:00Z', sessionId: 'BF', message: { role: 'user', content: 'go' } },
  { type: 'user', uuid: 'bf1', timestamp: '2026-01-01T00:00:02Z', sessionId: 'BF', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tx', content: 'RESULT-TEXT', is_error: false }] } },
]
const exBf = normalizeTranscriptSession('BF', resultOnly)
check(!!(exBf.meta.unpairedResults && exBf.meta.unpairedResults['tx']), 'unconsumed tool_result preserved on meta.unpairedResults')
const useOnly = normalizeTranscriptSession('BF', [
  { type: 'assistant', uuid: 'bf2', timestamp: '2026-01-01T00:00:01Z', sessionId: 'BF', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tx', name: 'Bash', input: { command: 'ls' } }] } },
])
const bfTool = mergeSession(exBf, useOnly).events.find((e) => e.toolUseId === 'tx')
check(!!bfTool && bfTool.toolResultText === 'RESULT-TEXT', 'result folds onto the tool event after merge (result-first, use-later)')
// Reverse order: tool_use ingested first, result-bearing file added later.
const bfTool2 = mergeSession(useOnly, exBf).events.find((e) => e.toolUseId === 'tx')
check(!!bfTool2 && bfTool2.toolResultText === 'RESULT-TEXT', 'result folds onto the tool event after merge (use-first, result-later)')
// A fully self-contained session must NOT carry unpairedResults (no case-file bloat).
check(tr.meta.unpairedResults === undefined, 'self-contained session has no unpairedResults overhead')

if (failures) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll checks passed')
