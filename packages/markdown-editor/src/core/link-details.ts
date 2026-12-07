export interface LinkDetailEntry {
  url: string
  title: string | null
  description: string | null
  image: string | null
}

export interface ParsedLinkDetailsResult {
  cleanedMarkdown: string
  detailsList: LinkDetailEntry[]
}

export interface EditorLinkMatch {
  url: string
  label: string
  start: number
  end: number
  lineStart: number
  lineEnd: number
  indent: string
}

const FENCE_OPEN_RE = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})/
const DETAILS_OPEN_RE = /^([ \t]*(?:>[ \t]*)*):::link-details\[([^\]\r\n]+)\][ \t]*$/
const DETAILS_CLOSE_RE = /^[ \t]*(?:>[ \t]*)*:::[ \t]*$/
const BLOCK_LINE_PREFIX_RE = /^[ \t]*(?:>[ \t]*)*/

function normalizeSingleLine(value: string | null | undefined): string | null {
  if (!value) return null
  const cleaned = value.replace(/\s+/g, " ").trim()
  return cleaned.length > 0 ? cleaned : null
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed
    }
    return null
  } catch {
    return null
  }
}

export function sanitizeLinkImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed
  }
  return sanitizeHttpUrl(trimmed)
}

function normalizeLookupUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  try {
    const parsed = new URL(trimmed)
    return parsed.href
  } catch {
    return trimmed
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
}

function parseLinkDetailsBodyLines(url: string, lines: string[]): LinkDetailEntry {
  let title: string | null = null
  let description: string | null = null
  let image: string | null = null

  for (const rawLine of lines) {
    const line = rawLine.replace(BLOCK_LINE_PREFIX_RE, "").trim()
    if (!line) continue
    const colonIdx = line.indexOf(":")
    if (colonIdx <= 0) continue
    const key = line.slice(0, colonIdx).trim().toLowerCase()
    const val = line.slice(colonIdx + 1).trim()
    if (!val) continue

    if (key === "title") {
      title = normalizeSingleLine(val)
    } else if (key === "description") {
      description = normalizeSingleLine(val)
    } else if (key === "image") {
      image = sanitizeLinkImageUrl(val)
    }
  }

  return {
    url: url.trim(),
    title,
    description,
    image,
  }
}

interface ParsedBlockSpan {
  url: string
  entry: LinkDetailEntry
  startLine: number
  endLine: number
}

function findClosedLinkDetailBlocks(lines: string[]): ParsedBlockSpan[] {
  const blocks: ParsedBlockSpan[] = []
  let activeFenceChar: "`" | "~" | null = null
  let activeFenceLen = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const fenceMatch = FENCE_OPEN_RE.exec(line)
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1]
      const char = marker[0] as "`" | "~"
      if (!activeFenceChar) {
        activeFenceChar = char
        activeFenceLen = marker.length
        continue
      }
      if (activeFenceChar === char && marker.length >= activeFenceLen) {
        activeFenceChar = null
        activeFenceLen = 0
        continue
      }
    }

    if (activeFenceChar) continue

    const openMatch = DETAILS_OPEN_RE.exec(line)
    if (!openMatch?.[2]) continue

    const rawUrl = openMatch[2].trim()
    let closeIdx = -1
    for (let j = i + 1; j < lines.length; j++) {
      const innerLine = lines[j] ?? ""
      if (FENCE_OPEN_RE.test(innerLine)) {
        break
      }
      if (DETAILS_CLOSE_RE.test(innerLine)) {
        closeIdx = j
        break
      }
    }

    if (closeIdx === -1) continue

    const entry = parseLinkDetailsBodyLines(rawUrl, lines.slice(i + 1, closeIdx))
    blocks.push({
      url: rawUrl,
      entry,
      startLine: i,
      endLine: closeIdx,
    })
    i = closeIdx
  }

  return blocks
}

/**
 * Parse and strip `:::link-details[url] ... :::` blocks from Markdown outside fenced code blocks.
 * Returns the cleaned Markdown for rendering plus all extracted detail entries.
 */
export function parseAndStripLinkDetails(markdown: string): ParsedLinkDetailsResult {
  if (!markdown) {
    return { cleanedMarkdown: "", detailsList: [] }
  }

  const normalized = markdown.replace(/\r\n/g, "\n")
  const lines = normalized.split("\n")
  const blocks = findClosedLinkDetailBlocks(lines)
  if (blocks.length === 0) {
    return { cleanedMarkdown: markdown, detailsList: [] }
  }

  const detailsList: LinkDetailEntry[] = []
  const outLines: string[] = []
  let blockCursor = 0

  for (let i = 0; i < lines.length; i++) {
    const nextBlock = blocks[blockCursor]
    if (nextBlock && i === nextBlock.startLine) {
      if (nextBlock.entry.title || nextBlock.entry.description || nextBlock.entry.image) {
        detailsList.push(nextBlock.entry)
      }
      i = nextBlock.endLine
      blockCursor++

      // Collapse a duplicate blank line when a standalone block sat between two blank lines
      const prevLine = outLines[outLines.length - 1]
      const followingLine = lines[i + 1]
      if (
        prevLine !== undefined &&
        prevLine.trim() === "" &&
        followingLine !== undefined &&
        followingLine.trim() === ""
      ) {
        i++
      }
      continue
    }
    outLines.push(lines[i] ?? "")
  }

  return {
    cleanedMarkdown: outLines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd(),
    detailsList,
  }
}

/**
 * Format a `:::link-details[url]` block with optional line indentation.
 */
export function formatLinkDetailsBlock(entry: LinkDetailEntry, indent = ""): string {
  const safeUrl = entry.url.trim()
  const lines: string[] = [`${indent}:::link-details[${safeUrl}]`]

  const cleanTitle = normalizeSingleLine(entry.title)
  const cleanDescription = normalizeSingleLine(entry.description)
  const cleanImage = sanitizeLinkImageUrl(entry.image)

  if (cleanTitle) {
    lines.push(`${indent}title: ${cleanTitle}`)
  }
  if (cleanDescription) {
    lines.push(`${indent}description: ${cleanDescription}`)
  }
  if (cleanImage) {
    lines.push(`${indent}image: ${cleanImage}`)
  }
  lines.push(`${indent}:::`)
  return lines.join("\n")
}

function computeLineOffsets(text: string): Array<{ start: number; end: number; text: string }> {
  const lines: Array<{ start: number; end: number; text: string }> = []
  let cursor = 0
  const rawLines = text.split("\n")
  for (let i = 0; i < rawLines.length; i++) {
    const lineText = rawLines[i] ?? ""
    const start = cursor
    const end = start + lineText.length
    lines.push({ start, end, text: lineText })
    cursor = end + 1
  }
  return lines
}

function computeContinuationIndent(lineText: string): string {
  const quoteMatch = /^([ \t]*(?:>[ \t]*)+)/.exec(lineText)
  if (quoteMatch?.[1]) {
    return quoteMatch[1]
  }
  const listMatch = /^([ \t]*)(?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?\s+/.exec(lineText)
  if (listMatch) {
    const leading = listMatch[1] ?? ""
    return `${leading}  `
  }
  const leadingMatch = /^([ \t]*)/.exec(lineText)
  return leadingMatch?.[1] ?? ""
}

function isProtectedRange(
  start: number,
  end: number,
  protectedRanges: Array<{ start: number; end: number }>,
): boolean {
  return protectedRanges.some((r) => start < r.end && end > r.start)
}

function readBalancedUrlUntilParen(
  text: string,
  openParenIdx: number,
): {
  url: string
  closeParenIdx: number
} | null {
  let depth = 0
  let i = openParenIdx + 1
  // Skip optional leading whitespace
  while (i < text.length && (text[i] === " " || text[i] === "\t")) i++
  const urlStart = i

  while (i < text.length) {
    const ch = text[i]
    if (ch === "\n" || ch === "\r") return null
    if (ch === "(") {
      depth++
      i++
      continue
    }
    if (ch === ")") {
      if (depth === 0) {
        const rawInner = text.slice(urlStart, i).trim()
        // Support optional markdown title: (https://... "title")
        const spaceIdx = rawInner.search(/\s/)
        const rawUrl = spaceIdx > 0 ? rawInner.slice(0, spaceIdx) : rawInner
        return { url: rawUrl, closeParenIdx: i }
      }
      depth--
      i++
      continue
    }
    i++
  }
  return null
}

function trimBareUrlTrailingPunctuation(raw: string): string {
  let out = raw
  while (out.length > 0) {
    const last = out[out.length - 1]
    if (!last) break
    if (/[.,;:!?'"]/.test(last)) {
      out = out.slice(0, -1)
      continue
    }
    if (last === ")") {
      const openCount = (out.match(/\(/g) || []).length
      const closeCount = (out.match(/\)/g) || []).length
      if (closeCount > openCount) {
        out = out.slice(0, -1)
        continue
      }
    }
    break
  }
  return out
}

/**
 * Find clickable HTTP(S) links in editor Markdown (markdown links, autolinks, bare URLs),
 * skipping code blocks, inline code, images, embeds, and `:::link-details` blocks.
 */
export function findMarkdownLinksInText(markdown: string): EditorLinkMatch[] {
  if (!markdown) return []

  const normalized = markdown.replace(/\r\n/g, "\n")
  const lines = computeLineOffsets(normalized)
  const rawLines = lines.map((l) => l.text)
  const detailBlocks = findClosedLinkDetailBlocks(rawLines)

  const protectedRanges: Array<{ start: number; end: number }> = []

  // 1. Protect fenced code blocks
  let activeFenceChar: "`" | "~" | null = null
  let activeFenceLen = 0
  let fenceStartOffset = 0
  for (let i = 0; i < lines.length; i++) {
    const lineInfo = lines[i]
    if (!lineInfo) continue
    const fenceMatch = FENCE_OPEN_RE.exec(lineInfo.text)
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1]
      const char = marker[0] as "`" | "~"
      if (!activeFenceChar) {
        activeFenceChar = char
        activeFenceLen = marker.length
        fenceStartOffset = lineInfo.start
        continue
      }
      if (activeFenceChar === char && marker.length >= activeFenceLen) {
        protectedRanges.push({ start: fenceStartOffset, end: lineInfo.end })
        activeFenceChar = null
        activeFenceLen = 0
      }
    }
  }
  if (activeFenceChar) {
    protectedRanges.push({ start: fenceStartOffset, end: normalized.length })
  }

  // 2. Protect :::link-details blocks
  for (const block of detailBlocks) {
    const startLine = lines[block.startLine]
    const endLine = lines[block.endLine]
    if (startLine && endLine) {
      protectedRanges.push({ start: startLine.start, end: endLine.end })
    }
  }

  // 3. Protect inline code spans
  const inlineCodeRe = /(`+)([^`\n]+?)\1/g
  for (const m of normalized.matchAll(inlineCodeRe)) {
    if (
      typeof m.index === "number" &&
      !isProtectedRange(m.index, m.index + m[0].length, protectedRanges)
    ) {
      protectedRanges.push({ start: m.index, end: m.index + m[0].length })
    }
  }

  // 4. Protect embed tags and markdown images
  const embedOrImageRe =
    /(?:!\[[^\]]*\]\([^)\n]+\)|@\[(?:embed|video|youtube)\]\([^)\n]+\)|::embed\[[^\]\n]+\])/gi
  for (const m of normalized.matchAll(embedOrImageRe)) {
    if (typeof m.index === "number") {
      protectedRanges.push({ start: m.index, end: m.index + m[0].length })
    }
  }

  const results: EditorLinkMatch[] = []
  const occupiedRanges: Array<{ start: number; end: number }> = [...protectedRanges]

  const resolveLineMeta = (pos: number) => {
    for (const l of lines) {
      if (pos >= l.start && pos <= l.end) {
        return { lineStart: l.start, lineEnd: l.end, indent: computeContinuationIndent(l.text) }
      }
    }
    return { lineStart: 0, lineEnd: normalized.length, indent: "" }
  }

  // A. Markdown links: [label](url)
  const mdLinkStartRe = /(?<![!@])\[([^\]\n]+)\]\(/g
  for (const m of normalized.matchAll(mdLinkStartRe)) {
    const idx = m.index
    if (typeof idx !== "number") continue
    const label = m[1] ?? ""
    const openParenIdx = idx + m[0].length - 1
    const parsedParen = readBalancedUrlUntilParen(normalized, openParenIdx)
    if (!parsedParen) continue
    const end = parsedParen.closeParenIdx + 1
    if (isProtectedRange(idx, end, occupiedRanges)) continue
    const url = sanitizeHttpUrl(parsedParen.url)
    if (!url) continue

    const lineMeta = resolveLineMeta(idx)
    occupiedRanges.push({ start: idx, end })
    results.push({
      url,
      label: label.trim() || url,
      start: idx,
      end,
      ...lineMeta,
    })
  }

  // B. Autolinks: <https://...>
  const autoLinkRe = /<(https?:\/\/[^>\s]+)>/gi
  for (const m of normalized.matchAll(autoLinkRe)) {
    const idx = m.index
    if (typeof idx !== "number") continue
    const end = idx + m[0].length
    if (isProtectedRange(idx, end, occupiedRanges)) continue
    const url = sanitizeHttpUrl(m[1])
    if (!url) continue

    const lineMeta = resolveLineMeta(idx)
    occupiedRanges.push({ start: idx, end })
    results.push({
      url,
      label: url,
      start: idx,
      end,
      ...lineMeta,
    })
  }

  // C. Bare URLs: https://...
  const bareUrlRe = /https?:\/\/[^\s<>[\]()'"]+(?:\([^\s<>()]*\)[^\s<>[\]()'"]*)*/gi
  for (const m of normalized.matchAll(bareUrlRe)) {
    const idx = m.index
    if (typeof idx !== "number") continue
    const trimmed = trimBareUrlTrailingPunctuation(m[0])
    if (!trimmed) continue
    const end = idx + trimmed.length
    if (isProtectedRange(idx, end, occupiedRanges)) continue
    const url = sanitizeHttpUrl(trimmed)
    if (!url) continue

    const lineMeta = resolveLineMeta(idx)
    occupiedRanges.push({ start: idx, end })
    results.push({
      url,
      label: url,
      start: idx,
      end,
      ...lineMeta,
    })
  }

  results.sort((a, b) => a.start - b.start)
  return results
}

/**
 * Find whether a `:::link-details[url]` block already exists directly below a link's line
 * (or within the contiguous cluster of `:::link-details` blocks following that line).
 */
export function hasLinkDetailsForLink(markdown: string, link: EditorLinkMatch): boolean {
  const normalized = markdown.replace(/\r\n/g, "\n")
  const lines = computeLineOffsets(normalized)
  const rawLines = lines.map((l) => l.text)
  const blocks = findClosedLinkDetailBlocks(rawLines)
  const targetNormalizedUrl = normalizeLookupUrl(link.url)

  const linkLineIdx = lines.findIndex((l) => l.start === link.lineStart)
  if (linkLineIdx === -1) return false

  // Check the cluster of link-details blocks immediately after linkLineIdx (allowing at most 1 blank line before cluster)
  let scanLine = linkLineIdx + 1
  if (rawLines[scanLine]?.trim() === "") scanLine++

  while (scanLine < rawLines.length) {
    const block = blocks.find((b) => b.startLine === scanLine)
    if (!block) break
    if (normalizeLookupUrl(block.url) === targetNormalizedUrl) {
      return true
    }
    scanLine = block.endLine + 1
    if (rawLines[scanLine]?.trim() === "") scanLine++
  }

  return false
}

/**
 * Insert or update a `:::link-details[url]` block right below the line containing `link`.
 */
export function upsertLinkDetailsBlock(
  markdown: string,
  link: EditorLinkMatch,
  entry: LinkDetailEntry,
): string {
  const normalized = markdown.replace(/\r\n/g, "\n")
  const lines = computeLineOffsets(normalized)
  const rawLines = lines.map((l) => l.text)
  const blocks = findClosedLinkDetailBlocks(rawLines)
  const targetNormalizedUrl = normalizeLookupUrl(link.url)

  const linkLineIdx = lines.findIndex((l) => l.start === link.lineStart)
  if (linkLineIdx === -1) return markdown

  const formatted = formatLinkDetailsBlock(entry, link.indent)
  const formattedLines = formatted.split("\n")

  // Scan the contiguous cluster of link-details blocks right below linkLineIdx
  let scanLine = linkLineIdx + 1
  if (rawLines[scanLine]?.trim() === "") scanLine++

  let lastClusterEndLine = linkLineIdx
  let matchedBlock: ParsedBlockSpan | null = null

  while (scanLine < rawLines.length) {
    const block = blocks.find((b) => b.startLine === scanLine)
    if (!block) break
    lastClusterEndLine = block.endLine
    if (normalizeLookupUrl(block.url) === targetNormalizedUrl) {
      matchedBlock = block
      break
    }
    scanLine = block.endLine + 1
    if (rawLines[scanLine]?.trim() === "") scanLine++
  }

  if (matchedBlock) {
    const existingOpen = DETAILS_OPEN_RE.exec(rawLines[matchedBlock.startLine] ?? "")
    const blockIndent = existingOpen?.[1] ?? link.indent
    const replacementLines = formatLinkDetailsBlock(entry, blockIndent).split("\n")
    const nextLines = [
      ...rawLines.slice(0, matchedBlock.startLine),
      ...replacementLines,
      ...rawLines.slice(matchedBlock.endLine + 1),
    ]
    return nextLines.join("\n")
  }

  const insertAfterIdx = lastClusterEndLine
  const nextLines = [
    ...rawLines.slice(0, insertAfterIdx + 1),
    ...formattedLines,
    ...rawLines.slice(insertAfterIdx + 1),
  ]
  return nextLines.join("\n")
}

/**
 * Enrich rendered HTML `<a href="...">` tags with `data-link-*` attributes
 * matching extracted `LinkDetailEntry` items (without altering visible link text or layout).
 */
export function enrichRenderedLinksHtml(html: string, detailsList: LinkDetailEntry[]): string {
  if (!html || detailsList.length === 0) return html

  const queuesByNormalizedUrl = new Map<string, LinkDetailEntry[]>()
  const fallbackByNormalizedUrl = new Map<string, LinkDetailEntry>()

  for (const entry of detailsList) {
    const key = normalizeLookupUrl(entry.url)
    if (!key) continue
    const queue = queuesByNormalizedUrl.get(key)
    if (queue) {
      queue.push(entry)
    } else {
      queuesByNormalizedUrl.set(key, [entry])
    }
    if (!fallbackByNormalizedUrl.has(key)) {
      fallbackByNormalizedUrl.set(key, entry)
    }
  }

  if (queuesByNormalizedUrl.size === 0) return html

  return html.replace(/<a\b([^>]*)>/gi, (fullMatch, attrs: string) => {
    if (/\bdata-link-details=/i.test(attrs)) return fullMatch

    const hrefMatch = /\bhref=(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? ""
    if (!rawHref) return fullMatch

    const decodedHref = decodeBasicHtmlEntities(rawHref)
    const lookupKey = normalizeLookupUrl(decodedHref)
    const queue = queuesByNormalizedUrl.get(lookupKey)
    const entry =
      (queue && queue.length > 0 ? queue.shift() : undefined) ??
      fallbackByNormalizedUrl.get(lookupKey)

    if (!entry) return fullMatch

    const extraAttrs: string[] = ['data-link-details="true"']
    if (entry.title) {
      extraAttrs.push(`data-link-title="${escapeHtmlAttr(entry.title)}"`)
    }
    if (entry.description) {
      extraAttrs.push(`data-link-description="${escapeHtmlAttr(entry.description)}"`)
    }
    if (entry.image) {
      extraAttrs.push(`data-link-image="${escapeHtmlAttr(entry.image)}"`)
    }

    return `<a${attrs} ${extraAttrs.join(" ")}>`
  })
}

/**
 * Extract embedded link details from a rendered `<a data-link-details="true">` element.
 */
export function extractLinkDetailsFromAnchor(anchor: HTMLAnchorElement): LinkDetailEntry | null {
  const hasFlag = anchor.dataset.linkDetails === "true"
  const title = anchor.dataset.linkTitle?.trim() || null
  const description = anchor.dataset.linkDescription?.trim() || null
  const image = sanitizeLinkImageUrl(anchor.dataset.linkImage)

  if (!hasFlag && !title && !description && !image) return null
  if (!title && !description && !image) return null

  return {
    url: anchor.href,
    title,
    description,
    image,
  }
}
