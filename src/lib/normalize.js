// Pure, framework-free normalization of agent session logs (Claude Code and Codex CLI)
// into timeline events.
// Imported by the parser web worker (and usable standalone for verification).

import { EVENT_TYPES, SESSION_KIND } from './constants.js'

// ---------------------------------------------------------------------------
// File-kind detection
// ---------------------------------------------------------------------------

// Record `type` values used by Codex CLI rollout (session) files.
const CODEX_RECORD_TYPES = new Set(['session_meta', 'response_item', 'event_msg', 'turn_context'])

// Inspect the first few parsed records to decide what kind of file this is.
export function detectFileKind(records) {
  for (const r of records) {
    if (!r || typeof r !== 'object') continue
    // Codex rollout session: typed records wrapping a `payload`.
    if (typeof r.type === 'string' && r.payload && CODEX_RECORD_TYPES.has(r.type)) return 'codex'
    // Codex command history: { session_id, ts(epoch-seconds), text }
    if (typeof r.text === 'string' && typeof r.session_id === 'string' && typeof r.ts === 'number')
      return 'codex-history'
    // history.jsonl records: { display, timestamp(epoch-ms int), project, sessionId }
    if (typeof r.display === 'string' && typeof r.timestamp === 'number') return 'history'
    // transcript records carry a `type` and usually a `message`
    if (typeof r.type === 'string') return 'transcript'
  }
  return 'transcript'
}

// ---------------------------------------------------------------------------
// Content classification
// ---------------------------------------------------------------------------

// Extract plain text from a tool_result.content (string | list of text blocks).
function toolResultToText(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
      .join('\n')
  }
  return ''
}

const SLASH_CMD_RE = /<command-(?:name|message)>/

// True when a `user` record's content is a genuine human prompt (not a tool result).
function isRealPrompt(content) {
  if (typeof content === 'string') return true
  if (Array.isArray(content)) {
    const hasToolResult = content.some((b) => b && b.type === 'tool_result')
    if (hasToolResult) return false
    return content.some((b) => b && b.type === 'text')
  }
  return false
}

function promptText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text || '')
      .join('\n')
  }
  return ''
}

// ---------------------------------------------------------------------------
// Tool-result map: tool_use_id -> { text, isError }
// ---------------------------------------------------------------------------

function buildToolResultMap(records) {
  const map = new Map()
  for (const r of records) {
    const msg = r && r.message
    if (!msg || msg.role !== 'user' || !Array.isArray(msg.content)) continue
    for (const b of msg.content) {
      if (b && b.type === 'tool_result' && b.tool_use_id) {
        map.set(b.tool_use_id, {
          text: toolResultToText(b.content),
          isError: !!b.is_error,
        })
      }
    }
  }
  return map
}

// ---------------------------------------------------------------------------
// Record -> events
// ---------------------------------------------------------------------------

// Convert a single transcript record into zero-or-more timeline events.
function recordToEvents(record, index, toolResultMap, sessionId) {
  const events = []
  const tsISO = record.timestamp || null
  const ts = tsISO ? Date.parse(tsISO) : null
  const base = {
    sessionId,
    tsISO,
    ts,
    uuid: record.uuid,
    parentUuid: record.parentUuid ?? null,
    rawIndex: index,
    isSidechain: !!record.isSidechain,
  }
  // Event ids combine the sessionId with the record's file index — NOT record.uuid,
  // which can be missing or duplicated in concatenated/resumed transcripts. The
  // sessionId prefix keeps ids unique ACROSS sessions too (the supertimeline renders
  // every session at once), and the index keeps them unique within a session. Ids
  // are the key for the virtualizer, flags, translation and search, so they must be
  // globally unique. (Matches the codex/history normalizers' session-scoped ids.)
  const rid = `${sessionId}:${index}`

  const msg = record.message
  const type = record.type

  if (type === 'user') {
    const content = msg && msg.content
    if (isRealPrompt(content)) {
      const text = promptText(content)
      events.push({
        ...base,
        id: `${rid}#p`,
        type: EVENT_TYPES.PROMPT,
        role: 'user',
        text,
        isSlashCommand: SLASH_CMD_RE.test(text),
      })
    }
    // tool_result-bearing user records produce no standalone events; they are
    // folded into the matching tool event via toolResultMap.
    return events
  }

  if (type === 'assistant' && msg && Array.isArray(msg.content)) {
    const model = msg.model || null
    msg.content.forEach((block, bi) => {
      if (!block || typeof block !== 'object') return
      if (block.type === 'text') {
        events.push({
          ...base,
          id: `${rid}#t${bi}`,
          type: EVENT_TYPES.RESPONSE,
          role: 'assistant',
          model,
          text: block.text || '',
        })
      } else if (block.type === 'thinking') {
        events.push({
          ...base,
          id: `${rid}#k${bi}`,
          type: EVENT_TYPES.THINKING,
          role: 'assistant',
          model,
          text: block.thinking || '',
        })
      } else if (block.type === 'tool_use') {
        const result = toolResultMap.get(block.id) || null
        const inputText = safeStringify(block.input)
        events.push({
          ...base,
          id: `${rid}#u${bi}`,
          type: EVENT_TYPES.TOOL,
          role: 'assistant',
          model,
          toolName: block.name || 'tool',
          toolUseId: block.id,
          toolInput: block.input,
          toolInputText: inputText,
          toolResultText: result ? result.text : '',
          isError: result ? result.isError : false,
          // For Task tool calls, surface the sub-agent type if present.
          agentType:
            block.name === 'Task' && block.input
              ? block.input.subagent_type || block.input.description || null
              : null,
          // searchable text combines input + result
          text: inputText + (result ? '\n' + result.text : ''),
        })
      }
    })
    return events
  }

  if (type === 'system') {
    events.push({
      ...base,
      id: `${rid}#s`,
      type: EVENT_TYPES.SYSTEM,
      role: 'system',
      subtype: record.subtype || null,
      text: typeof record.content === 'string' ? record.content : record.subtype || 'system event',
    })
    return events
  }

  // progress / queue-operation / file-history-snapshot -> not timeline events
  return events
}

function safeStringify(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

// ---------------------------------------------------------------------------
// Sub-agent thread grouping & correlation
// ---------------------------------------------------------------------------

// Group sidechain records into threads by walking parentUuid chains, then
// normalize each into its own ordered sub-timeline.
function buildThreads(sidechainRecords, toolResultMap) {
  if (!sidechainRecords.length) return []
  const byUuid = new Map()
  for (const r of sidechainRecords) if (r.uuid) byUuid.set(r.uuid, r)

  // Find roots (parentUuid null or pointing outside the sidechain set).
  const roots = sidechainRecords.filter((r) => !r.parentUuid || !byUuid.has(r.parentUuid))

  // Build children index.
  const children = new Map()
  for (const r of sidechainRecords) {
    if (r.parentUuid && byUuid.has(r.parentUuid)) {
      if (!children.has(r.parentUuid)) children.set(r.parentUuid, [])
      children.get(r.parentUuid).push(r)
    }
  }

  const threads = []
  for (const root of roots) {
    // Walk the chain depth-first preserving file order within siblings.
    const ordered = []
    const stack = [root]
    const seen = new Set()
    while (stack.length) {
      const node = stack.shift()
      if (!node || seen.has(node.uuid)) continue
      seen.add(node.uuid)
      ordered.push(node)
      const kids = (children.get(node.uuid) || []).slice().sort((a, b) => a._idx - b._idx)
      stack.unshift(...kids)
    }
    const events = []
    ordered.forEach((rec) => {
      recordToEvents(rec, rec._idx, toolResultMap, rec.sessionId).forEach((e) => events.push(e))
    })
    const rootPrompt = events.find((e) => e.type === EVENT_TYPES.PROMPT)
    threads.push({
      id: root.uuid,
      rootPromptText: rootPrompt ? rootPrompt.text : '',
      events,
    })
  }
  return threads
}

// Correlate sidechain threads to the Task tool events that spawned them.
function correlateThreads(taskEvents, threads) {
  const remaining = new Set(threads)
  // Primary: exact prompt match.
  for (const task of taskEvents) {
    const wanted = (task.toolInput && (task.toolInput.prompt || task.toolInput.description)) || ''
    if (!wanted) continue
    for (const th of remaining) {
      if (th.rootPromptText && th.rootPromptText.trim() === wanted.trim()) {
        task.thread = th.events
        remaining.delete(th)
        break
      }
    }
  }
  // Fallback: assign leftover threads to unmatched Task events in order.
  const leftoverTasks = taskEvents.filter((t) => !t.thread)
  const leftoverThreads = [...remaining]
  for (let i = 0; i < leftoverTasks.length && i < leftoverThreads.length; i++) {
    leftoverTasks[i].thread = leftoverThreads[i].events
  }
}

// ---------------------------------------------------------------------------
// Session normalization
// ---------------------------------------------------------------------------

// Normalize all records belonging to one transcript session into events + meta.
export function normalizeTranscriptSession(sessionId, records) {
  // Stamp original order for stable sorting.
  records.forEach((r, i) => {
    if (r._idx === undefined) r._idx = i
  })

  const toolResultMap = buildToolResultMap(records)
  const main = records.filter((r) => !r.isSidechain)
  const side = records.filter((r) => r.isSidechain)

  const events = []
  main.forEach((rec) => {
    recordToEvents(rec, rec._idx, toolResultMap, sessionId).forEach((e) => events.push(e))
  })

  const threads = buildThreads(side, toolResultMap)
  const taskEvents = events.filter((e) => e.type === EVENT_TYPES.TOOL && e.toolName === 'Task')
  correlateThreads(taskEvents, threads)

  const meta = computeMeta(sessionId, records, events, SESSION_KIND.TRANSCRIPT)
  meta.unattachedThreads = threads.filter((t) => !taskEvents.some((te) => te.thread === t.events)).length
  return { sessionId, events, meta }
}

// ---------------------------------------------------------------------------
// Codex CLI normalization
// ---------------------------------------------------------------------------
//
// Codex rollout files differ structurally from Claude transcripts: each line is a
// typed envelope ({ timestamp, type, payload }). The genuine conversation lives in
// two parallel streams — we take user prompts from `event_msg.user_message` (clean,
// already stripped of injected AGENTS.md / environment context) and assistant text
// from `response_item` assistant messages (the canonical model output). Tools come
// from `response_item.function_call` paired with `function_call_output` by call_id,
// plus `web_search_call`. Reasoning is normally encrypted (no plaintext) so it only
// yields a thinking event when a summary/content text is actually present.

// Flatten a Codex message `content` array (input_text / output_text / text blocks).
function codexMessageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
    .filter(Boolean)
    .join('\n')
}

// function_call_output.output is usually a string blob; tolerate an object form.
function codexOutputToText(output) {
  if (output == null) return ''
  if (typeof output === 'string') return output
  if (typeof output === 'object') {
    if (typeof output.output === 'string') return output.output
    if (typeof output.text === 'string') return output.text
    return safeStringify(output)
  }
  return String(output)
}

// Human-readable input for a Codex tool call. exec_command/write_stdin get a
// command-first view; anything else falls back to pretty-printed arguments.
function codexCallInputText(name, args, rawArgs) {
  if (args && typeof args === 'object') {
    if (name === 'exec_command' && typeof args.cmd === 'string') {
      let t = args.cmd
      if (args.sandbox_permissions) {
        t += `\n# requested: ${args.sandbox_permissions}`
        if (args.justification) t += ` — ${args.justification}`
      }
      return t
    }
    if (name === 'write_stdin') {
      return `stdin → ${args.session_id || ''}\n${args.chars != null ? args.chars : ''}`
    }
    return safeStringify(args)
  }
  if (typeof rawArgs === 'string') return rawArgs
  return ''
}

// A shell tool result is an error when the captured exit code is non-zero.
function codexResultIsError(text) {
  if (!text) return false
  const m = /exited with code (\d+)/.exec(text)
  return m ? m[1] !== '0' : false
}

// Reasoning is usually encrypted; surface only any plaintext summary/content.
function codexReasoningText(payload) {
  const parts = []
  const collect = (v) => {
    if (typeof v === 'string') parts.push(v)
    else if (Array.isArray(v))
      v.forEach((b) => {
        if (typeof b === 'string') parts.push(b)
        else if (b && typeof b === 'object' && typeof b.text === 'string') parts.push(b.text)
      })
  }
  collect(payload.summary)
  collect(payload.content)
  return parts.filter(Boolean).join('\n').trim()
}

// Normalize a single Codex rollout session into timeline events + meta.
export function normalizeCodexSession(sessionId, records) {
  records.forEach((r, i) => {
    if (r._idx === undefined) r._idx = i
  })

  // Pre-index tool outputs by call_id so each function_call carries its result.
  const outMap = new Map()
  for (const r of records) {
    const p = r && r.payload
    if (r && r.type === 'response_item' && p && p.type === 'function_call_output' && p.call_id) {
      outMap.set(p.call_id, codexOutputToText(p.output))
    }
  }

  const events = []
  let currentModel = null
  const cx = {
    cwd: null,
    cliVersion: null,
    provider: null,
    originator: null,
    systemPrompt: null,
    userInstructions: null,
    sessionStart: null,
  }

  for (const r of records) {
    if (!r || typeof r !== 'object') continue
    const p = r.payload || {}
    const tsISO = r.timestamp || null
    const ts = tsISO ? Date.parse(tsISO) : null
    const uid = `${sessionId}:${r._idx}`
    const base = {
      sessionId,
      tsISO,
      ts: ts != null && !Number.isNaN(ts) ? ts : null,
      uuid: uid,
      parentUuid: null,
      rawIndex: r._idx,
      isSidechain: false,
    }

    if (r.type === 'session_meta') {
      cx.sessionStart = p.timestamp || tsISO
      cx.cwd = p.cwd || cx.cwd
      cx.cliVersion = p.cli_version || cx.cliVersion
      cx.provider = p.model_provider || cx.provider
      cx.originator = p.originator || cx.originator
      const bi = p.base_instructions
      cx.systemPrompt = (bi && (typeof bi === 'string' ? bi : bi.text)) || cx.systemPrompt
      events.push({
        ...base,
        id: `${uid}#meta`,
        type: EVENT_TYPES.SYSTEM,
        role: 'system',
        subtype: 'session_start',
        text: `Codex session start — provider=${p.model_provider || '?'} originator=${
          p.originator || '?'
        } cli=${p.cli_version || '?'} cwd=${p.cwd || '?'}`,
      })
      continue
    }

    if (r.type === 'turn_context') {
      if (p.model) currentModel = p.model
      if (!cx.cwd && p.cwd) cx.cwd = p.cwd
      if (!cx.userInstructions && p.user_instructions) cx.userInstructions = p.user_instructions
      continue
    }

    if (r.type === 'event_msg') {
      // Genuine user prompts (already stripped of injected system context).
      if (p.type === 'user_message' && typeof p.message === 'string' && p.message.trim()) {
        events.push({
          ...base,
          id: `${uid}#p`,
          type: EVENT_TYPES.PROMPT,
          role: 'user',
          text: p.message,
          isSlashCommand: SLASH_CMD_RE.test(p.message),
        })
      }
      // agent_message duplicates the assistant response_item; skip it.
      continue
    }

    if (r.type === 'response_item') {
      if (p.type === 'message') {
        // Assistant text is canonical; user/developer messages here are injected
        // context (AGENTS.md, environment, permissions) — captured in meta, not shown.
        if (p.role === 'assistant') {
          const text = codexMessageText(p.content)
          if (text) {
            events.push({
              ...base,
              id: `${uid}#r`,
              type: EVENT_TYPES.RESPONSE,
              role: 'assistant',
              model: currentModel,
              text,
            })
          }
        }
        continue
      }

      if (p.type === 'function_call') {
        let args = null
        try {
          args = p.arguments ? JSON.parse(p.arguments) : null
        } catch {
          args = p.arguments
        }
        const inputText = codexCallInputText(p.name, args, p.arguments)
        const resultText = outMap.get(p.call_id) || ''
        events.push({
          ...base,
          id: `${uid}#u`,
          type: EVENT_TYPES.TOOL,
          role: 'assistant',
          model: currentModel,
          toolName: p.name || 'tool',
          toolUseId: p.call_id || null,
          toolInput: args,
          toolInputText: inputText,
          toolResultText: resultText,
          isError: codexResultIsError(resultText),
          agentType: null,
          text: inputText + (resultText ? '\n' + resultText : ''),
        })
        continue
      }

      if (p.type === 'web_search_call') {
        const action = p.action || {}
        const queries = Array.isArray(action.queries)
          ? action.queries
          : action.query
            ? [action.query]
            : []
        const inputText = queries.join('\n')
        events.push({
          ...base,
          id: `${uid}#w`,
          type: EVENT_TYPES.TOOL,
          role: 'assistant',
          model: currentModel,
          toolName: 'web_search',
          toolUseId: p.id || null,
          toolInput: action,
          toolInputText: inputText || '(web search)',
          toolResultText: `status: ${p.status || 'unknown'}`,
          isError: p.status === 'failed',
          agentType: null,
          text: inputText,
        })
        continue
      }

      if (p.type === 'reasoning') {
        const text = codexReasoningText(p)
        if (text) {
          events.push({
            ...base,
            id: `${uid}#k`,
            type: EVENT_TYPES.THINKING,
            role: 'assistant',
            model: currentModel,
            text,
          })
        }
        continue
      }
    }
  }

  const meta = computeMeta(sessionId, records, events, SESSION_KIND.CODEX)
  meta.project = cx.cwd || meta.project
  meta.version = cx.cliVersion || meta.version
  meta.provider = cx.provider || null
  meta.originator = cx.originator || null
  meta.systemPrompt = cx.systemPrompt || null
  meta.userInstructions = cx.userInstructions || null
  if (cx.sessionStart) {
    const st = Date.parse(cx.sessionStart)
    if (!Number.isNaN(st)) meta.startTs = meta.startTs == null ? st : Math.min(meta.startTs, st)
  }
  return { sessionId, events, meta }
}

// Normalize Codex command history ({ session_id, ts(epoch-seconds), text }).
export function normalizeCodexHistorySession(sessionId, records) {
  records.sort((a, b) => (a.ts || 0) - (b.ts || 0))
  const events = records.map((r, i) => {
    const ts = typeof r.ts === 'number' ? r.ts * 1000 : Date.parse(r.ts)
    return {
      id: `${sessionId}#ch${i}`,
      sessionId,
      type: EVENT_TYPES.PROMPT,
      role: 'user',
      ts: Number.isNaN(ts) ? null : ts,
      tsISO: Number.isNaN(ts) ? null : new Date(ts).toISOString(),
      text: r.text || '',
      isSlashCommand: SLASH_CMD_RE.test(r.text || ''),
      rawIndex: i,
    }
  })
  const meta = computeMeta(sessionId, records, events, SESSION_KIND.CODEX_HISTORY)
  return { sessionId, events, meta }
}

// Normalize history.jsonl records (already grouped by session) into prompt events.
export function normalizeHistorySession(sessionId, records) {
  records.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
  const events = records.map((r, i) => {
    const raw = typeof r.timestamp === 'number' ? r.timestamp : Date.parse(r.timestamp)
    const ts = Number.isNaN(raw) ? null : raw
    return {
      id: `${sessionId}#h${i}`,
      sessionId,
      type: EVENT_TYPES.PROMPT,
      role: 'user',
      ts,
      tsISO: ts != null ? new Date(ts).toISOString() : null,
      text: r.display || '',
      isSlashCommand: SLASH_CMD_RE.test(r.display || ''),
      project: r.project || null,
      rawIndex: i,
      hasPasted: r.pastedContents && Object.keys(r.pastedContents).length > 0,
    }
  })
  const meta = computeMeta(sessionId, records, events, SESSION_KIND.HISTORY)
  meta.project = records[0] && records[0].project
  return { sessionId, events, meta }
}

function computeMeta(sessionId, records, events, kind) {
  const models = new Set()
  const toolHistogram = {}
  const perType = {}
  let minTs = Infinity
  let maxTs = -Infinity
  let firstPrompt = ''

  for (const e of events) {
    perType[e.type] = (perType[e.type] || 0) + 1
    if (e.model) models.add(e.model)
    if (e.type === EVENT_TYPES.TOOL && e.toolName) {
      toolHistogram[e.toolName] = (toolHistogram[e.toolName] || 0) + 1
    }
    if (e.ts != null && !Number.isNaN(e.ts)) {
      if (e.ts < minTs) minTs = e.ts
      if (e.ts > maxTs) maxTs = e.ts
    }
    if (!firstPrompt && e.type === EVENT_TYPES.PROMPT && e.text) {
      firstPrompt = e.text.slice(0, 200)
    }
  }

  const sample = records.find((r) => r.slug || r.cwd || r.project) || records[0] || {}
  return {
    sessionId,
    kind,
    slug: sample.slug || null,
    project: sample.cwd || sample.project || null,
    gitBranch: sample.gitBranch || null,
    version: sample.version || null,
    models: [...models],
    toolHistogram,
    perType,
    eventCount: events.length,
    recordCount: records.length,
    startTs: minTs === Infinity ? null : minTs,
    endTs: maxTs === -Infinity ? null : maxTs,
    firstPrompt,
  }
}
