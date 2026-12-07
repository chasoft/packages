/**
 * Markdown image size syntax (Obsidian-style alias suffix on the alt text):
 *
 *   ![alt|tiny](url)    ![alt|small](url)   ![alt|medium](url)   ![alt|large](url)
 *   ![alt|350](url)     free size: width in px
 *   ![|small](url)      empty alt is fine
 *
 * Images without a suffix keep the default (responsive, full width up to the container).
 */

export const IMAGE_SIZE_PRESETS = {
  tiny: 120,
  small: 240,
  medium: 480,
  large: 720,
} as const

export type ImageSizePreset = keyof typeof IMAGE_SIZE_PRESETS
/** A preset name, or a free width in px as a numeric string. */
export type ImageSize = ImageSizePreset | `${number}`

export const IMAGE_SIZE_PRESET_NAMES = Object.keys(IMAGE_SIZE_PRESETS) as ImageSizePreset[]
export const MIN_FREE_IMAGE_WIDTH = 16
export const MAX_FREE_IMAGE_WIDTH = 4000

const SIZE_TOKEN_RE = /^(tiny|small|medium|large|\d{1,4})$/i

export interface ParsedImageAlt {
  alt: string
  size: ImageSize | null
  /** Width in px for the size, or null for default sizing. */
  width: number | null
}

export function parseImageAlt(rawAlt: string): ParsedImageAlt {
  const idx = rawAlt.lastIndexOf("|")
  if (idx === -1) return { alt: rawAlt, size: null, width: null }
  const token = rawAlt.slice(idx + 1).trim()
  if (!SIZE_TOKEN_RE.test(token)) return { alt: rawAlt, size: null, width: null }
  const altRaw = rawAlt.slice(0, idx)
  const alt = /(?<!\\)\\$/.test(altRaw) ? altRaw.slice(0, -1) : altRaw
  const lower = token.toLowerCase()
  if (lower in IMAGE_SIZE_PRESETS) {
    const preset = lower as ImageSizePreset
    return { alt, size: preset, width: IMAGE_SIZE_PRESETS[preset] }
  }
  const width = Number(lower)
  if (width < MIN_FREE_IMAGE_WIDTH) return { alt: rawAlt, size: null, width: null }
  return { alt, size: String(width) as ImageSize, width }
}

export function clampFreeWidth(width: number): number {
  return Math.min(MAX_FREE_IMAGE_WIDTH, Math.max(MIN_FREE_IMAGE_WIDTH, Math.round(width)))
}

/** Build alt text with the given size suffix (null removes it). */
export function formatImageAlt(alt: string, size: ImageSize | null): string {
  return size ? `${alt}|${size}` : alt
}

/** Matches a markdown image: `![alt](url "title")`. Groups: 1 = alt, 2 = rest `(...)`. */
const MARKDOWN_IMAGE_RE = /!\[([^\]\n]*)\](\([^)\n]*\))/g

export interface EditorImageMatch {
  start: number
  end: number
  /** Offsets of the alt text inside the markdown source. */
  altStart: number
  altEnd: number
  alt: string
  size: ImageSize | null
}

/** Find markdown images in editor text, skipping fenced code blocks. */
export function findMarkdownImagesInText(markdown: string): EditorImageMatch[] {
  if (!markdown.includes("![")) return []
  const out: EditorImageMatch[] = []

  const fenced: Array<[number, number]> = []
  const fenceRe = /^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?=\n|$)|$)/gm
  for (let m = fenceRe.exec(markdown); m; m = fenceRe.exec(markdown)) {
    fenced.push([m.index, m.index + m[0].length])
  }

  MARKDOWN_IMAGE_RE.lastIndex = 0
  for (let m = MARKDOWN_IMAGE_RE.exec(markdown); m; m = MARKDOWN_IMAGE_RE.exec(markdown)) {
    const start = m.index
    if (fenced.some(([s, e]) => start >= s && start < e)) continue
    const rawAlt = m[1] ?? ""
    const parsed = parseImageAlt(rawAlt)
    out.push({
      start,
      end: start + m[0].length,
      altStart: start + 2,
      altEnd: start + 2 + rawAlt.length,
      alt: parsed.alt,
      size: parsed.size,
    })
  }
  return out
}

/** Return `markdown` with the image's size replaced (null clears it). */
export function setImageSizeInText(
  markdown: string,
  image: Pick<EditorImageMatch, "altStart" | "altEnd" | "alt">,
  size: ImageSize | null,
): string {
  return (
    markdown.slice(0, image.altStart) +
    formatImageAlt(image.alt, size) +
    markdown.slice(image.altEnd)
  )
}

const SIZED_IMAGE_ALT_OR_CODE_RE =
  /(`+)[^\n]*?\1|!\[([^\]\n]*?)(?<!\\)\|(tiny|small|medium|large|\d{1,4})\s*\](?=\()/gi

/**
 * Escape the `|` of `![alt|size](url)` as `\|` so GFM tables don't treat it as a
 * cell separator. Marked/remark unescapes it back, so the rendered alt still holds `|size`.
 * Skips fenced code blocks and inline code spans.
 */
export function escapeImageSizePipes(markdown: string): string {
  if (!markdown.includes("|") || !markdown.includes("![")) return markdown
  let fence: string | null = null
  return markdown
    .split("\n")
    .map((line) => {
      const f = /^ {0,3}(```|~~~)/.exec(line)
      if (f) {
        if (fence === null) fence = f[1] ?? null
        else if (f[1] === fence) fence = null
        return line
      }
      if (fence !== null) return line
      return line.replace(
        SIZED_IMAGE_ALT_OR_CODE_RE,
        (match, codeTicks: string | undefined, alt: string, size: string) =>
          codeTicks ? match : `![${alt}\\|${size}]`,
      )
    })
    .join("\n")
}

/** Invisible separator used between alt and size while rendering (survives any renderer). */
export const IMAGE_SIZE_MARK = "\u2063"

/**
 * Renderer-agnostic form of `escapeImageSizePipes`: swap the `|` of `![alt|size]` for an
 * invisible separator so neither GFM tables nor escape handling eat it. Skips code.
 * `applyImageSizesToHtml` understands both forms.
 */
export function markImageSizes(markdown: string): string {
  if (!markdown.includes("|") || !markdown.includes("![")) return markdown
  let fence: string | null = null
  return markdown
    .split("\n")
    .map((line) => {
      const f = /^ {0,3}(```|~~~)/.exec(line)
      if (f) {
        if (fence === null) fence = f[1] ?? null
        else if (f[1] === fence) fence = null
        return line
      }
      if (fence !== null) return line
      return line.replace(
        SIZED_IMAGE_ALT_OR_CODE_RE,
        (match, codeTicks: string | undefined, alt: string, size: string) =>
          codeTicks ? match : `![${alt}${IMAGE_SIZE_MARK}${size}]`,
      )
    })
    .join("\n")
}

function escapeAttr(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
}

const IMG_TAG_RE = /<img\b[^>]*>/gi
const ALT_ATTR_RE = /\balt="([^"]*)"/i

function decodeAttr(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
}

/**
 * Post-process rendered HTML: strip the `|size` suffix from alt and set a numeric
 * `width` attribute (no inline style, so strict sanitizers only need to allow `width`).
 */
export function applyImageSizesToHtml(html: string): string {
  if (!html.includes("|") && !html.includes(IMAGE_SIZE_MARK)) return html
  return html.replace(IMG_TAG_RE, (tag) => {
    const altMatch = ALT_ATTR_RE.exec(tag)
    if (!altMatch) return tag
    const parsed = parseImageAlt(decodeAttr(altMatch[1] ?? "").replaceAll(IMAGE_SIZE_MARK, "|"))
    if (!parsed.size || parsed.width === null) return tag
    const next = tag
      .replace(ALT_ATTR_RE, `alt="${escapeAttr(parsed.alt)}"`)
      .replace(/\swidth="[^"]*"/i, "")
    return next.replace(/^<img\b/i, `<img width="${clampFreeWidth(parsed.width)}"`)
  })
}
