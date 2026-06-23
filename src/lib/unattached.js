// Shared copy + count helpers for the "agent transcripts unloaded" affordances.
// Two surfaces consume them: the per-session MetadataPanel chip inside an open
// tab, and the per-card SessionPicker line in the session grid. Keeping the
// branched tooltip wording in one place ensures the analyst sees consistent
// phrasing wherever the warning appears, and that adding a third surface later
// doesn't fork the copy.

export function unattachedTotal(meta) {
  if (!meta) return 0
  return (meta.unattachedAgents || 0) + (meta.unattachedThreads || 0)
}

// Branched tooltip — Chromium/WebKit render `\n` in `title` attributes as a
// single space (only Firefox honors newlines), so each branch is a single
// sentence. Wording differs by what's actually wrong:
//   - unattachedAgents: parent Agent call exists in the loaded transcript but
//     its sub-agent sidecar wasn't loaded — the data IS missing.
//   - unattachedThreads: sidecar records loaded but have no parent Agent call
//     in this session — the data is now rendered as orphan synthetic boxes
//     in the timeline (not lost), just unattached to a parent.
//   - mainFileMissing: the analyst only dropped sidecars, no main transcript.
export function unattachedTooltip(meta) {
  const ua = (meta && meta.unattachedAgents) || 0
  const ut = (meta && meta.unattachedThreads) || 0
  if (meta && meta.mainFileMissing) {
    return `Only sub-agent sidecars were loaded for this session. ${ut} orphan transcript${ut === 1 ? '' : 's'} render in the timeline; drop the main <sessionId>.jsonl to see the parent conversation.`
  }
  if (!ua && !ut) return ''
  const agentsMissing =
    ua && `${ua} Agent call${ua === 1 ? '' : 's'} with no sub-agent transcript loaded — drop the session's subagents/ folder to include them`
  const orphans =
    ut &&
    `${ut} orphan sub-agent transcript${ut === 1 ? '' : 's'} shown in the timeline (sidecar records with no parent Agent call in this session)`
  if (ua && !ut) return `${agentsMissing}.`
  if (!ua && ut) return `${orphans}.`
  return `${agentsMissing}; ${orphans}.`
}

// Short chip label. Wording reflects whether the data is missing (no sidecar
// loaded) or merely orphan (sidecar present, no parent — visible as synthetic
// boxes in the timeline).
export function unattachedLabel(meta) {
  const ua = (meta && meta.unattachedAgents) || 0
  const ut = (meta && meta.unattachedThreads) || 0
  if (meta && meta.mainFileMissing) {
    return `no main transcript — ${ut} orphan${ut === 1 ? '' : 's'}`
  }
  if (ua && !ut) return `${ua} transcript${ua === 1 ? '' : 's'} missing`
  if (!ua && ut) return `${ut} orphan${ut === 1 ? '' : 's'} in timeline`
  // Mixed: keep both counts visible, plural label.
  const total = ua + ut
  return `${total} agent transcript${total === 1 ? '' : 's'} flagged`
}
