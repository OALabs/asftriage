import { onMounted, onBeforeUnmount } from 'vue'

// Scope Ctrl/Cmd+A to the message card the user is reading. When the caret or text
// selection sits inside a card, the first Ctrl/Cmd+A selects just that card's text
// instead of the whole page. Best-practice guardrails so this only ever enhances
// the default, never surprises:
//   - Form fields (input/textarea/select/contenteditable) are left to the native
//     select-all — required so the search box and note editor keep working.
//   - It only acts when the caret/selection is actually inside a card; with no card
//     in context, the native page-wide select-all is untouched.
//   - Progressive: once the whole card is already selected, a second Ctrl/Cmd+A
//     falls through to the native select-all (the page), so the user is never
//     trapped inside one card.
const CARD_SELECTOR = '.cf-card'

function isEditable(el) {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

function cardOfSelection(sel) {
  const node = sel && sel.anchorNode
  if (!node) return null
  const el = node.nodeType === 1 ? node : node.parentElement
  return el ? el.closest(CARD_SELECTOR) : null
}

// True when the current selection already spans the node's full contents. Compared
// by DOM range boundaries (not text), so whitespace normalization can't fool it.
function selectionCoversNode(sel, node) {
  if (!sel.rangeCount || sel.isCollapsed) return false
  const nodeRange = document.createRange()
  nodeRange.selectNodeContents(node)
  const cur = sel.getRangeAt(0)
  return (
    cur.compareBoundaryPoints(Range.START_TO_START, nodeRange) <= 0 &&
    cur.compareBoundaryPoints(Range.END_TO_END, nodeRange) >= 0
  )
}

export function useScopedSelectAll() {
  function onKeydown(e) {
    if ((e.key !== 'a' && e.key !== 'A') || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
    // Let text fields handle their own select-all.
    if (isEditable(document.activeElement)) return
    const sel = window.getSelection()
    const card = cardOfSelection(sel)
    if (!card) return // caret isn't in a card — leave the page-wide select-all alone
    // Select only the card BODY (the message text), not the header (role + timestamp).
    // Sub-agent child events render as their own top-level cards in the flattened
    // timeline, not as DOM descendants of the parent — so this body is just this
    // card's own message text.
    const body = card.querySelector('.cf-card-body')
    if (!body) return // collapsed card has no body — leave native select-all alone
    // Progressive: if the body is already fully selected, fall through to native.
    if (selectionCoversNode(sel, body)) return
    e.preventDefault()
    sel.selectAllChildren(body)
  }

  onMounted(() => document.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
}
