export interface ClipboardHtmlImage {
  placeholder: string
  src: string
  alt: string
}

export interface HtmlToMarkdownResult {
  markdown: string
  images: ClipboardHtmlImage[]
  usedHtml: boolean
}

export type HtmlDocumentParser = (html: string) => Document

const SEMANTIC_HTML_SELECTOR = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "strike",
  "code",
  "pre",
  "a[href]",
  "img",
  "picture",
  "ul",
  "ol",
  "li",
  "blockquote",
  "table",
  "hr",
  "figure",
  "iframe",
  'input[type="checkbox"]',
].join(",")

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "BUTTON"])

function defaultParseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html")
}

export function extractHtmlFragment(rawHtml: string): string {
  const startMarker = "<!--StartFragment-->"
  const endMarker = "<!--EndFragment-->"
  const startIdx = rawHtml.indexOf(startMarker)
  const endIdx = rawHtml.indexOf(endMarker)
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return rawHtml.slice(startIdx + startMarker.length, endIdx)
  }
  return rawHtml
}

function getInlineStyleSignals(el: Element): {
  bold: boolean
  italic: boolean
  strike: boolean
  monospacePre: boolean
} {
  const style = (el.getAttribute("style") || "").toLowerCase()
  if (!style) {
    return { bold: false, italic: false, strike: false, monospacePre: false }
  }

  let bold = false
  const fwMatch = style.match(/font-weight\s*:\s*([^;]+)/)
  if (fwMatch?.[1]) {
    const val = fwMatch[1].trim()
    const num = Number.parseInt(val, 10)
    if (val === "bold" || val === "bolder" || (!Number.isNaN(num) && num >= 600)) {
      bold = true
    }
  }

  const italic = /font-style\s*:\s*(?:italic|oblique)/.test(style)
  const strike = /text-decoration(?:-line)?\s*:[^;]*line-through/.test(style)
  const monospacePre =
    /white-space\s*:\s*pre/.test(style) &&
    /font-family\s*:[^;]*(?:monospace|consolas|monaco|menlo|courier|fira|jetbrains)/i.test(style)

  return { bold, italic, strike, monospacePre }
}

/**
 * Determine whether HTML carries meaningful rich formatting or images instead of
 * being a syntax-colored plain-text/code-editor wrapper.
 */
export function shouldPreferHtml(doc: Document, plainText: string): boolean {
  if (!doc.body) return false
  if (!plainText.trim()) return true

  const hasSemanticTags = Boolean(doc.body.querySelector(SEMANTIC_HTML_SELECTOR))
  if (hasSemanticTags) {
    return true
  }

  // Check for code-editor wrappers (e.g., VS Code copies highlighted HTML with monospace + white-space: pre)
  const styledEls = [...doc.body.querySelectorAll("[style]")]
  const looksLikeCodeEditor = styledEls.some((el) => getInlineStyleSignals(el).monospacePre)
  if (looksLikeCodeEditor) {
    return false
  }

  // Google Docs / Apple Notes often represent bold/italic/strikethrough purely via inline styles on <span>
  return styledEls.some((el) => {
    const signals = getInlineStyleSignals(el)
    return signals.bold || signals.italic || signals.strike
  })
}

function pickSrcFromSrcset(srcset: string | null): string {
  if (!srcset) return ""
  const candidates = srcset
    .split(",")
    .map((entry) => entry.trim().split(/\s+/)[0] || "")
    .filter(Boolean)
  return candidates[candidates.length - 1] || ""
}

function isUsableImageUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  if (lower.startsWith("http://") || lower.startsWith("https://")) return true
  if (lower.startsWith("blob:")) return true
  // Skip tiny placeholder SVGs; accept real raster/svg data URIs if non-empty
  if (lower.startsWith("data:image/")) {
    if (lower.startsWith("data:image/svg+xml") && trimmed.length < 220) return false
    return true
  }
  return false
}

function isTrackingPixel(img: Element): boolean {
  const w = img.getAttribute("width")?.trim()
  const h = img.getAttribute("height")?.trim()
  if ((w === "0" || w === "1") && (h === "0" || h === "1")) return true
  const style = (img.getAttribute("style") || "").toLowerCase()
  if (/display\s*:\s*none/.test(style) || /visibility\s*:\s*hidden/.test(style)) return true
  return false
}

function resolveUrlWithBase(raw: string, baseHref: string | null): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) return trimmed
  if (baseHref && /^https?:\/\//i.test(baseHref)) {
    try {
      return new URL(trimmed, baseHref).toString()
    } catch {
      return trimmed
    }
  }
  return trimmed
}

function resolveImageSrc(img: Element, baseHref: string | null): string {
  if (isTrackingPixel(img)) return ""

  const candidates = [
    img.getAttribute("data-src"),
    img.getAttribute("data-original"),
    img.getAttribute("data-lazy-src"),
    img.getAttribute("src"),
    pickSrcFromSrcset(img.getAttribute("data-srcset")),
    pickSrcFromSrcset(img.getAttribute("srcset")),
  ]

  // Check parent <picture> <source> elements if <img> itself only has a placeholder
  const parent = img.parentElement
  if (parent?.tagName === "PICTURE") {
    for (const source of parent.querySelectorAll("source")) {
      const fromSource = pickSrcFromSrcset(
        source.getAttribute("data-srcset") || source.getAttribute("srcset"),
      )
      if (fromSource) candidates.push(fromSource)
    }
  }

  for (const candidate of candidates) {
    if (!candidate) continue
    const resolved = resolveUrlWithBase(candidate, baseHref)
    if (isUsableImageUrl(resolved)) {
      return resolved
    }
  }

  return ""
}

function cleanAltText(raw: string | null): string {
  return (raw || "").replace(/\s+/g, " ").replace(/[[\]]/g, "").trim()
}

function wrapInline(text: string, prefix: string, suffix = prefix): string {
  if (!text.trim()) return text
  const leading = text.match(/^\s*/)?.[0] ?? ""
  const trailing = text.match(/\s*$/)?.[0] ?? ""
  const core = text.slice(leading.length, text.length - trailing.length)
  if (!core) return text
  return `${leading}${prefix}${core}${suffix}${trailing}`
}

function wrapInlineCode(text: string): string {
  const clean = text.replace(/\r?\n/g, " ")
  if (!clean.trim()) return ""
  const matches = clean.match(/`+/g)
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0
  const fence = "`".repeat(maxRun + 1)
  const needsPad = clean.startsWith("`") || clean.endsWith("`")
  return needsPad ? `${fence} ${clean} ${fence}` : `${fence}${clean}${fence}`
}

function extractPreText(pre: Element): string {
  let out = ""
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += node.nodeValue ?? ""
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    if (SKIPPED_TAGS.has(el.tagName)) return
    if (el.tagName === "BR") {
      out += "\n"
      return
    }
    for (const child of el.childNodes) {
      walk(child)
    }
    if (el.tagName === "DIV" || el.tagName === "P") {
      if (!out.endsWith("\n")) out += "\n"
    }
  }
  walk(pre)
  return out.replace(/\r\n/g, "\n").replace(/\n+$/, "")
}

function detectCodeLanguage(pre: Element): string {
  const candidates = [pre, pre.querySelector("code")].filter((x): x is Element => Boolean(x))
  for (const el of candidates) {
    const dataLang = el.getAttribute("data-language") || el.getAttribute("data-lang")
    if (dataLang?.trim()) return dataLang.trim().toLowerCase()
    const cls = el.getAttribute("class") || ""
    const match = cls.match(/(?:^|\s)(?:language-|lang-)([a-z0-9_+-]+)/i)
    if (match?.[1]) return match[1].toLowerCase()
  }
  return ""
}

function sanitizeHref(raw: string | null): string {
  const trimmed = (raw || "").trim()
  if (!trimmed) return ""
  if (/^javascript:/i.test(trimmed)) return ""
  return trimmed.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s+/g, "%20")
}

interface ConvertContext {
  images: ClipboardHtmlImage[]
  imageBySrc: Map<string, ClipboardHtmlImage>
  listDepth: number
  baseHref: string | null
}

function registerImage(ctx: ConvertContext, src: string, alt: string): ClipboardHtmlImage {
  const existing = ctx.imageBySrc.get(src)
  if (existing) {
    if (!existing.alt && alt) existing.alt = alt
    return existing
  }
  const index = ctx.images.length
  const entry: ClipboardHtmlImage = {
    placeholder: `__MD_CLIP_IMG_${index}__`,
    src,
    alt,
  }
  ctx.images.push(entry)
  ctx.imageBySrc.set(src, entry)
  return entry
}

function convertChildren(node: Node, ctx: ConvertContext): string {
  let out = ""
  for (const child of node.childNodes) {
    out += convertNode(child, ctx)
  }
  return out
}

function convertList(listEl: Element, ctx: ConvertContext, ordered: boolean): string {
  const indent = "  ".repeat(ctx.listDepth)
  const startAttr = ordered ? Number.parseInt(listEl.getAttribute("start") || "1", 10) : 1
  let itemNum = Number.isNaN(startAttr) ? 1 : startAttr

  const lines: string[] = []
  for (const child of listEl.children) {
    if (child.tagName !== "LI") continue
    const checkbox = child.querySelector(
      ':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]',
    )
    const marker = checkbox
      ? `- [${(checkbox as HTMLInputElement).checked ? "x" : " "}] `
      : ordered
        ? `${itemNum}. `
        : "- "
    if (ordered && !checkbox) itemNum += 1

    const nestedCtx: ConvertContext = { ...ctx, listDepth: ctx.listDepth + 1 }
    let rawBody = convertChildren(child, nestedCtx)
    // Trim outer spacing and keep nested lists or continuation paragraphs aligned
    rawBody = rawBody
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{2,}(?=\s*(?:[-*]|\d+\.)\s)/g, "\n")
      .replace(/\n{2,}/g, `\n${indent}  `)
      .trim()

    if (!rawBody) continue
    lines.push(`${indent}${marker}${rawBody}`)
  }

  if (lines.length === 0) return ""
  const content = lines.join("\n")
  return ctx.listDepth === 0 ? `\n\n${content}\n\n` : `\n${content}`
}

function convertTable(tableEl: Element, ctx: ConvertContext): string {
  const rows: string[][] = []
  const rowEls = [...tableEl.querySelectorAll("tr")].filter((tr) => tr.closest("table") === tableEl)
  for (const tr of rowEls) {
    const cells = [...tr.children]
      .filter((c) => c.tagName === "TH" || c.tagName === "TD")
      .map((cell) =>
        convertChildren(cell, ctx)
          .replace(/\r?\n+/g, " ")
          .replace(/\s+/g, " ")
          .replace(/\|/g, "\\|")
          .trim(),
      )
    if (cells.length > 0) rows.push(cells)
  }

  if (rows.length === 0) return ""
  const colCount = Math.max(...rows.map((r) => r.length))
  if (colCount === 0) return ""

  const normalizeRow = (r: string[]) => {
    const padded = [...r]
    while (padded.length < colCount) padded.push("")
    return `| ${padded.join(" | ")} |`
  }

  const header = normalizeRow(rows[0])
  const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
  const body = rows.slice(1).map(normalizeRow)
  return `\n\n${[header, separator, ...body].join("\n")}\n\n`
}

function convertNode(node: Node, ctx: ConvertContext): string {
  if (node.nodeType === 3) {
    // Collapse source HTML whitespace runs into a single space
    return (node.nodeValue ?? "").replace(/\s+/g, " ")
  }
  if (node.nodeType !== 1) return ""

  const el = node as Element
  const tag = el.tagName
  if (SKIPPED_TAGS.has(tag)) return ""

  if (tag === "BR") return "\n"
  if (tag === "HR") return "\n\n---\n\n"

  if (tag === "IMG") {
    const src = resolveImageSrc(el, ctx.baseHref)
    if (!src) return ""
    const alt = cleanAltText(el.getAttribute("alt"))
    const entry = registerImage(ctx, src, alt)
    return `![${entry.alt}](${entry.placeholder})`
  }

  if (tag === "IFRAME") {
    const src = sanitizeHref(el.getAttribute("src"))
    if (!src || !/^https?:\/\//i.test(src)) return ""
    return `\n\n[${src}](${src})\n\n`
  }

  if (tag === "INPUT") {
    return ""
  }

  if (tag === "PRE") {
    const codeText = extractPreText(el)
    if (!codeText.trim()) return ""
    const lang = detectCodeLanguage(el)
    const backtickRuns = codeText.match(/`{3,}/g)
    const maxFence = backtickRuns ? Math.max(...backtickRuns.map((m) => m.length)) : 2
    const fence = "`".repeat(Math.max(3, maxFence + 1))
    return `\n\n${fence}${lang}\n${codeText}\n${fence}\n\n`
  }

  if (tag === "CODE" || tag === "KBD" || tag === "SAMP") {
    return wrapInlineCode(el.textContent ?? "")
  }

  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1))
    const inner = convertChildren(el, ctx).replace(/\s+/g, " ").trim()
    if (!inner) return ""
    return `\n\n${"#".repeat(level)} ${inner}\n\n`
  }

  if (tag === "BLOCKQUOTE") {
    const inner = convertChildren(el, ctx)
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
    if (!inner) return ""
    const quoted = inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n")
    return `\n\n${quoted}\n\n`
  }

  if (tag === "UL") return convertList(el, ctx, false)
  if (tag === "OL") return convertList(el, ctx, true)
  if (tag === "TABLE") return convertTable(el, ctx)

  if (tag === "A") {
    const href = sanitizeHref(resolveUrlWithBase(el.getAttribute("href") || "", ctx.baseHref))
    const inner = convertChildren(el, ctx).trim()
    if (!inner) return ""
    if (!href) return inner
    const headingMatch = inner.match(/^(#{1,6})\s+([^\n]+)$/)
    if (headingMatch) {
      return `\n\n${headingMatch[1]} [${headingMatch[2]}](${href})\n\n`
    }
    return `[${inner}](${href})`
  }

  if (tag === "STRONG" || tag === "B") {
    return wrapInline(convertChildren(el, ctx), "**")
  }
  if (tag === "EM" || tag === "I") {
    return wrapInline(convertChildren(el, ctx), "*")
  }
  if (tag === "DEL" || tag === "S" || tag === "STRIKE") {
    return wrapInline(convertChildren(el, ctx), "~~")
  }

  if (tag === "SPAN") {
    let inner = convertChildren(el, ctx)
    const signals = getInlineStyleSignals(el)
    if (signals.bold) inner = wrapInline(inner, "**")
    if (signals.italic) inner = wrapInline(inner, "*")
    if (signals.strike) inner = wrapInline(inner, "~~")
    return inner
  }

  if (tag === "FIGURE") {
    const inner = convertChildren(el, ctx).trim()
    return inner ? `\n\n${inner}\n\n` : ""
  }

  if (tag === "FIGCAPTION") {
    const inner = convertChildren(el, ctx).replace(/\s+/g, " ").trim()
    return inner ? `\n*${inner}*` : ""
  }

  if (
    tag === "P" ||
    tag === "DIV" ||
    tag === "SECTION" ||
    tag === "ARTICLE" ||
    tag === "MAIN" ||
    tag === "HEADER" ||
    tag === "FOOTER"
  ) {
    const inner = convertChildren(el, ctx).trim()
    if (!inner) return ""
    return `\n\n${inner}\n\n`
  }

  return convertChildren(el, ctx)
}

function finalizeMarkdown(raw: string): string {
  return raw
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+(?![-*>\d\s])/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function convertClipboardHtmlToMarkdown(
  rawHtml: string,
  plainText = "",
  parseHtml: HtmlDocumentParser = defaultParseHtml,
): HtmlToMarkdownResult {
  const fragment = extractHtmlFragment(rawHtml)
  if (!fragment.trim()) {
    return { markdown: plainText.trim(), images: [], usedHtml: false }
  }

  const doc = parseHtml(fragment)
  if (!shouldPreferHtml(doc, plainText)) {
    return { markdown: plainText.trim(), images: [], usedHtml: false }
  }

  const baseHref = doc.querySelector("base")?.getAttribute("href")?.trim() || null
  const ctx: ConvertContext = {
    images: [],
    imageBySrc: new Map(),
    listDepth: 0,
    baseHref,
  }

  const rawMd = convertNode(doc.body, ctx)
  const markdown = finalizeMarkdown(rawMd)

  if (!markdown && ctx.images.length === 0) {
    return { markdown: plainText.trim(), images: [], usedHtml: false }
  }

  return {
    markdown,
    images: ctx.images,
    usedHtml: true,
  }
}

/**
 * Resolve image placeholders without uploading: keep public http(s) images,
 * drop anything else (data:, blob:, relative) since it cannot be stored.
 */
export function inlineClipboardImages(markdown: string, images: ClipboardHtmlImage[]): string {
  let out = markdown
  for (const image of images) {
    const src = /^https?:\/\//i.test(image.src)
      ? image.src.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20")
      : null
    out = out.replace(
      new RegExp(`!\\[([^\\]]*)\\]\\(${image.placeholder}\\)`, "g"),
      (_m, alt: string) => (src ? `![${alt}](${src})` : ""),
    )
  }
  return out.replace(/\n{3,}/g, "\n\n").trim()
}
