// File-name pattern helpers shared by the parser worker. Extracted so the
// patterns are unit-testable without instantiating a Web Worker (the worker
// module references `self` at the top level and can't be imported in Node).

// Files we'll attempt to parse. A whole-project folder drop typically includes
// non-log artifacts (tool-results/*.txt screen captures, .DS_Store, screenshots,
// etc.); without this filter the worker JSON.parses every line of every such
// file and the resulting parseErrors flood obscures real ingest problems.
export const LOG_EXT_RE = /\.(jsonl|json)(\.gz)?$/i

// Sub-agent sidecar pairing: agent-<id>.jsonl + agent-<id>.meta.json. Pairing
// is by basename stem so the analyst can drop the whole project tree, the
// session subdir, or a flat selection — directory layout doesn't matter.
export const AGENT_META_RE = /^(agent-[^/\\]+)\.meta\.json$/i
export const AGENT_JSONL_RE = /^(agent-[^/\\]+)\.jsonl$/i

// Claude Code transcript files are named `<sessionId>.jsonl`. Used as a
// per-file sessionId fallback for records that don't carry sessionId themselves
// (e.g. `file-history-snapshot` records in v2.x logs), so they bucket with
// their siblings instead of forming a phantom `__unknown__` session.
export const TRANSCRIPT_SESSION_RE = /^([0-9a-f-]{16,})\.jsonl$/i

// Derive a stable basename from a File-like object. `File.name` from the
// recursive drag-drop walker is typically the basename already, but
// `webkitRelativePath` (set by <input webkitdirectory>) or future browsers
// could include path separators — normalize at the boundary so every match
// downstream is safe whether the input is `agent-X.jsonl` or
// `subagents/agent-X.jsonl`.
export function basename(file) {
  const raw = (file && (file.webkitRelativePath || file.name)) || ''
  return raw.split(/[\\/]/).pop()
}
