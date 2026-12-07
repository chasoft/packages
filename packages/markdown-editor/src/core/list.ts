export interface LineListEditResult {
  text: string
  selectionStart: number
  selectionEnd: number
}

const NUMBER_LINE_RE = /^(\s*)(\d+)\.(?:\s+|$)/
const OTHER_LIST_LINE_RE = /^(\s*)(?:-\s+\[[ xX]\]|[-*+])(?:\s+|$)/

interface LineSpan {
  text: string
  start: number
  end: number
}

function splitLineSpans(text: string): LineSpan[] {
  const lines: LineSpan[] = []
  let offset = 0
  for (const part of text.split("\n")) {
    lines.push({ text: part, start: offset, end: offset + part.length })
    offset += part.length + 1
  }
  return lines
}

/**
 * Toggle a numbered list (`1. `, `2. `, `3. `, ...) across all lines overlapping
 * `[selectionStart, selectionEnd]`. If all targeted non-empty lines are already numbered,
 * removes the numbering; otherwise numbers them sequentially.
 */
export function toggleNumberedListLines(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): LineListEditResult {
  const start = Math.min(selectionStart, selectionEnd)
  const end = Math.max(selectionStart, selectionEnd)
  const lines = splitLineSpans(text)

  let firstIdx = 0
  let lastIdx = lines.length - 1
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as LineSpan
    if (start >= l.start && start <= l.end) firstIdx = i
    if (end >= l.start && end <= l.end) lastIdx = i
  }
  if (end > start && lastIdx > firstIdx && end === (lines[lastIdx] as LineSpan).start) {
    lastIdx--
  }

  const targetSlice = lines.slice(firstIdx, lastIdx + 1)
  const nonEmpty = targetSlice.filter((l) => l.text.trim() !== "")
  const shouldRemove =
    nonEmpty.length > 0
      ? nonEmpty.every((l) => NUMBER_LINE_RE.test(l.text))
      : targetSlice.every((l) => NUMBER_LINE_RE.test(l.text))

  let nextNum = 1
  if (!shouldRemove && firstIdx > 0) {
    const prevMatch = NUMBER_LINE_RE.exec((lines[firstIdx - 1] as LineSpan).text)
    if (prevMatch?.[2]) nextNum = Number.parseInt(prevMatch[2], 10) + 1
  }

  let newStart = start
  let newEnd = end
  const outLines: string[] = []
  let runningOffset = 0

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as LineSpan
    const newLineStart = runningOffset
    let nextText = l.text
    let indentLen = 0
    let removedLen = 0
    let addedLen = 0

    if (i >= firstIdx && i <= lastIdx) {
      const numMatch = NUMBER_LINE_RE.exec(l.text)
      if (shouldRemove) {
        if (numMatch) {
          indentLen = (numMatch[1] ?? "").length
          removedLen = numMatch[0].length - indentLen
          nextText = l.text.slice(0, indentLen) + l.text.slice(numMatch[0].length)
        }
      } else if (nonEmpty.length === 0 || l.text.trim() !== "") {
        const prefix = `${nextNum++}. `
        if (numMatch) {
          indentLen = (numMatch[1] ?? "").length
          removedLen = numMatch[0].length - indentLen
          addedLen = prefix.length
          nextText = l.text.slice(0, indentLen) + prefix + l.text.slice(numMatch[0].length)
        } else {
          const otherMatch = OTHER_LIST_LINE_RE.exec(l.text)
          if (otherMatch) {
            indentLen = (otherMatch[1] ?? "").length
            removedLen = otherMatch[0].length - indentLen
            addedLen = prefix.length
            nextText = l.text.slice(0, indentLen) + prefix + l.text.slice(otherMatch[0].length)
          } else {
            indentLen = /^\s*/.exec(l.text)?.[0].length ?? 0
            addedLen = prefix.length
            nextText = l.text.slice(0, indentLen) + prefix + l.text.slice(indentLen)
          }
        }
      }
    }

    const mapOffset = (pos: number, isCollapsedOrEnd: boolean): number => {
      const inLine = pos - l.start
      if (inLine === 0 && start < end && !isCollapsedOrEnd) return newLineStart
      if (inLine < indentLen) return newLineStart + inLine
      if (inLine <= indentLen + removedLen) return newLineStart + indentLen + addedLen
      return newLineStart + addedLen + (inLine - removedLen)
    }

    if (i === firstIdx) newStart = mapOffset(start, start === end)
    if (i === lastIdx) newEnd = mapOffset(end, true)

    outLines.push(nextText)
    runningOffset += nextText.length + 1
  }

  return {
    text: outLines.join("\n"),
    selectionStart: newStart,
    selectionEnd: newEnd,
  }
}
