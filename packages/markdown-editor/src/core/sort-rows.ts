export type SortRowsDirection = "asc" | "desc"

export interface SortSelectedRowsResult {
  changed: boolean
  reason?: "single-line" | "identical"
  text: string
  selectionStart: number
  selectionEnd: number
  rowCount: number
  direction: SortRowsDirection
}

const rowCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

function compareRowsAsc(a: string, b: string): number {
  const primary = rowCollator.compare(a, b)
  if (primary !== 0) return primary
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Sort the full lines covered by `[selectionStart, selectionEnd]` in ascending or descending order.
 * When `mode` is `"toggle"` (default), sorts ASC unless the selected lines are already ASC, in which
 * case it flips to DESC.
 */
export function sortSelectedRows(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  mode: SortRowsDirection | "toggle" = "toggle",
): SortSelectedRowsResult {
  const rawStart = Math.max(0, Math.min(selectionStart, selectionEnd))
  const rawEnd = Math.min(text.length, Math.max(selectionStart, selectionEnd))

  const blockStart = rawStart === 0 ? 0 : text.lastIndexOf("\n", rawStart - 1) + 1
  const hadTrailingNewline = rawEnd > rawStart && text[rawEnd - 1] === "\n"
  const effectiveEnd = hadTrailingNewline ? rawEnd - 1 : rawEnd
  const nextNewline = text.indexOf("\n", effectiveEnd)
  const blockEnd = nextNewline === -1 ? text.length : nextNewline

  const selectedBlock = text.slice(blockStart, blockEnd)
  const lines = selectedBlock.split("\n")

  if (lines.length < 2) {
    return {
      changed: false,
      reason: "single-line",
      text,
      selectionStart,
      selectionEnd,
      rowCount: lines.length,
      direction: mode === "desc" ? "desc" : "asc",
    }
  }

  const ascLines = [...lines].sort(compareRowsAsc)
  const descLines = [...lines].sort((a, b) => -compareRowsAsc(a, b))
  const allIdentical = ascLines.every((line, idx) => line === descLines[idx])

  if (allIdentical) {
    return {
      changed: false,
      reason: "identical",
      text,
      selectionStart: blockStart,
      selectionEnd: blockStart + selectedBlock.length + (hadTrailingNewline ? 1 : 0),
      rowCount: lines.length,
      direction: mode === "desc" ? "desc" : "asc",
    }
  }

  const isAlreadyAsc = lines.every((line, idx) => line === ascLines[idx])
  const direction: SortRowsDirection = mode === "toggle" ? (isAlreadyAsc ? "desc" : "asc") : mode

  const nextLines = direction === "asc" ? ascLines : descLines
  const sortedBlock = nextLines.join("\n")
  const nextText = text.slice(0, blockStart) + sortedBlock + text.slice(blockEnd)
  const nextSelectionEnd = blockStart + sortedBlock.length + (hadTrailingNewline ? 1 : 0)

  return {
    changed: sortedBlock !== selectedBlock,
    text: nextText,
    selectionStart: blockStart,
    selectionEnd: nextSelectionEnd,
    rowCount: lines.length,
    direction,
  }
}
