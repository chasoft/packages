export const EDITOR_HOVERED_LINK_HIGHLIGHT = "editor-hovered-link"
export const EDITOR_HOVERED_LINK_DETAILS_HIGHLIGHT = "editor-hovered-link-details"

interface ActiveHighlightEntry {
  range: Range
  hasDetails: boolean
}

const activeEditorHighlights = new Map<string, ActiveHighlightEntry>()

/**
 * Return true when the browser supports the CSS Custom Highlight API.
 */
export function supportsCssHighlights(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined"
}

/**
 * Locate the DOM `Range` corresponding to character offsets `[start, end]`
 * inside a syntax-highlighted element whose textContent matches `text`.
 */
export function findTextRangeInElement(
  rootEl: HTMLElement,
  text: string,
  start: number,
  end: number,
): Range | null {
  const renderedText = rootEl.textContent ?? ""
  if (renderedText.slice(start, end) !== text.slice(start, end)) {
    return null
  }

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
  let currentOffset = 0
  let startNode: Text | null = null
  let startNodeOffset = 0
  let endNode: Text | null = null
  let endNodeOffset = 0

  let node = walker.nextNode() as Text | null
  while (node) {
    const len = node.data.length
    const nextOffset = currentOffset + len
    if (!startNode && start >= currentOffset && start <= nextOffset) {
      startNode = node
      startNodeOffset = start - currentOffset
    }
    if (end >= currentOffset && end <= nextOffset) {
      endNode = node
      endNodeOffset = end - currentOffset
      break
    }
    currentOffset = nextOffset
    node = walker.nextNode() as Text | null
  }

  if (!startNode || !endNode) return null
  try {
    const range = document.createRange()
    range.setStart(startNode, startNodeOffset)
    range.setEnd(endNode, endNodeOffset)
    return range
  } catch {
    return null
  }
}

function syncCssHighlightRegistry() {
  if (!supportsCssHighlights()) return

  const standardRanges: Range[] = []
  const detailsRanges: Range[] = []

  for (const entry of activeEditorHighlights.values()) {
    if (entry.hasDetails) {
      detailsRanges.push(entry.range)
    } else {
      standardRanges.push(entry.range)
    }
  }

  if (standardRanges.length > 0) {
    CSS.highlights.set(EDITOR_HOVERED_LINK_HIGHLIGHT, new Highlight(...standardRanges))
  } else {
    CSS.highlights.delete(EDITOR_HOVERED_LINK_HIGHLIGHT)
  }

  if (detailsRanges.length > 0) {
    CSS.highlights.set(EDITOR_HOVERED_LINK_DETAILS_HIGHLIGHT, new Highlight(...detailsRanges))
  } else {
    CSS.highlights.delete(EDITOR_HOVERED_LINK_DETAILS_HIGHLIGHT)
  }
}

/**
 * Register or clear the hovered-link CSS Custom Highlight for a given editor instance.
 */
export function setEditorHoveredLinkHighlight(
  instanceId: string,
  range: Range | null,
  hasDetails = false,
): void {
  if (range) {
    activeEditorHighlights.set(instanceId, { range, hasDetails })
  } else {
    activeEditorHighlights.delete(instanceId)
  }
  syncCssHighlightRegistry()
}

/**
 * Remove any active hovered-link CSS Custom Highlight owned by `instanceId`.
 */
export function clearEditorHoveredLinkHighlight(instanceId: string): void {
  if (!activeEditorHighlights.has(instanceId)) return
  activeEditorHighlights.delete(instanceId)
  syncCssHighlightRegistry()
}
