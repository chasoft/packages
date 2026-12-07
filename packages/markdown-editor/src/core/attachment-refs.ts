import { formatImageAlt, parseImageAlt } from "./image-size.js"
import { parseAndStripLinkDetails } from "./link-details.js"

export type AttachmentCategory = "media" | "audio" | "documents"
const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "svg",
  "bmp",
  "ico",
  "heic",
])

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogv"])
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac", "opus"])
const DOCUMENT_EXTS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "txt",
  "csv",
  "md",
  "zip",
  "tar",
  "gz",
  "json",
])

const KNOWN_ATTACHMENT_EXTS = new Set([
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  ...DOCUMENT_EXTS,
])

/** Extract lowercase file extension (without dot) from a filename or URL. */
export function extractFileExtension(filenameOrUrl: string): string {
  const clean = filenameOrUrl.split(/[?#]/)[0] ?? ""
  const lastSegment = clean.split("/").pop() ?? clean
  const dotIdx = lastSegment.lastIndexOf(".")
  if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return ""
  return lastSegment.slice(dotIdx + 1).toLowerCase()
}

/** Derive a readable filename from a URL or fallback string. */
export function filenameFromUrl(url: string, fallback = "attachment"): string {
  const clean = url.split(/[?#]/)[0] ?? ""
  const segment = clean.split("/").pop() ?? ""
  if (!segment) return fallback
  try {
    return decodeURIComponent(segment) || fallback
  } catch {
    return segment || fallback
  }
}

/** Classify an attachment into Media (image/video), Audio, or Documents. */
export function classifyAttachmentCategory(
  filenameOrUrl: string,
  mime?: string | null,
): AttachmentCategory {
  const normalizedMime = mime?.toLowerCase().trim() ?? ""
  if (normalizedMime.startsWith("image/") || normalizedMime.startsWith("video/")) {
    return "media"
  }
  if (normalizedMime.startsWith("audio/")) {
    return "audio"
  }
  if (normalizedMime) {
    return "documents"
  }

  const ext = extractFileExtension(filenameOrUrl)
  if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)) return "media"
  if (AUDIO_EXTS.has(ext)) return "audio"
  return "documents"
}

/** Format an uppercase short file format label such as PNG, MP3, or PDF. */
export function formatAttachmentExtLabel(filenameOrUrl: string, mime?: string | null): string {
  const ext = extractFileExtension(filenameOrUrl)
  if (ext) return ext.toUpperCase()
  const sub = mime?.split("/")[1]?.split(";")[0]?.trim()
  if (sub) {
    if (sub === "svg+xml") return "SVG"
    return sub.toUpperCase()
  }
  return "FILE"
}

function isAttachmentLinkUrl(url: string): boolean {
  if (!url || url.startsWith("data:")) return false
  if (url.includes("/media/")) return true
  const ext = extractFileExtension(url)
  return KNOWN_ATTACHMENT_EXTS.has(ext)
}

export interface ExtractedAttachmentRef {
  url: string
  filename: string
  mime?: string
}

/** Extract embedded images, media tags and attachment links from markdown. */
export function extractAttachmentRefs(content: string): ExtractedAttachmentRef[] {
  const byUrl = new Map<string, ExtractedAttachmentRef>()

  const addRef = (rawUrl: string, rawFilename?: string, mime?: string) => {
    const url = rawUrl.trim()
    if (!url || url.startsWith("Uploading ") || url.startsWith("#")) return
    if (byUrl.has(url)) return
    const fallbackName = filenameFromUrl(url)
    const filename = rawFilename?.trim() ? rawFilename.trim() : fallbackName
    byUrl.set(url, { url, filename, mime })
  }

  if (content) {
    // Strip :::link-details blocks and fenced code blocks so preview thumbnails / examples aren't mixed into note attachments
    const { cleanedMarkdown } = parseAndStripLinkDetails(content)
    const stripped = cleanedMarkdown.replace(/```[\s\S]*?```/g, "")

    // 1. Markdown images: ![alt](url)
    const mdImageRe = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
    for (const m of stripped.matchAll(mdImageRe)) {
      const alt = m[1]
      const url = m[2]
      if (url && !alt?.startsWith("Uploading ")) {
        addRef(url, alt && alt !== "image" ? alt : undefined)
      }
    }

    // 2. Markdown attachment links: [label](url) for known file extensions or /media/ paths
    const mdLinkRe = /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
    for (const m of stripped.matchAll(mdLinkRe)) {
      const label = m[1]
      const url = m[2]
      if (url && isAttachmentLinkUrl(url)) {
        addRef(url, label)
      }
    }

    // 3. HTML media tags: <img src="...">, <video src="...">, <audio src="...">
    const htmlMediaRe = /<(?:img|video|audio|source)\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi
    for (const m of stripped.matchAll(htmlMediaRe)) {
      if (m[1]) addRef(m[1])
    }
  }

  return Array.from(byUrl.values())
}

/** Produce a clean single-line plain-text preview from memo markdown for Calendar cells & cards. */
export function stripMarkdownForPreview(content: string, maxLength = 120): string {
  if (!content) return ""
  const { cleanedMarkdown } = parseAndStripLinkDetails(content)
  const text = cleanedMarkdown
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt) => (alt ? `[${alt}]` : "[image]"))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s+/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()

  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength - 1).trimEnd()}…`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function mapNonCodeMarkdownSegments(
  content: string,
  transform: (segment: string) => string,
): string {
  if (!content) return content
  const parts = content.split(/(```[\s\S]*?```)/g)
  return parts.map((part, idx) => (idx % 2 === 1 ? part : transform(part))).join("")
}

/** Suggest a safe filename preserving the original extension if the user omitted one. */
export function suggestRenamedFilename(currentFilename: string, rawInput: string): string {
  const trimmed = rawInput.split(/[\\/]/).pop()?.trim() ?? ""
  if (!trimmed) return currentFilename
  const currentExt = extractFileExtension(currentFilename)
  const cleanBase = trimmed.replace(/\.+$/, "")
  if (!cleanBase) return currentFilename
  if (currentExt && !extractFileExtension(cleanBase)) {
    return `${cleanBase}.${currentExt}`
  }
  return cleanBase
}

/** Format byte size into a compact human-readable label (e.g. 245 KB, 1.8 MB). */
export function formatAttachmentBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** Remove all Markdown/HTML attachment references pointing to `targetUrl` (outside fenced code blocks). */
export function removeAttachmentRefFromMarkdown(content: string, targetUrl: string): string {
  const url = targetUrl.trim()
  if (!content || !url) return content
  const escaped = escapeRegExp(url)

  const stripRef = (segment: string) => {
    let next = segment
    const mdImageRe = new RegExp(`!\\[[^\\]]*\\]\\(${escaped}(?:\\s+"[^"]*")?\\)`, "g")
    const mdLinkRe = new RegExp(`(?<!!)\\[[^\\]]*\\]\\(${escaped}(?:\\s+"[^"]*")?\\)`, "g")
    const htmlPairedRe = new RegExp(
      `<(video|audio)\\b[^>]*\\bsrc=["']${escaped}["'][^>]*>[\\s\\S]*?<\\/\\1>`,
      "gi",
    )
    const htmlTagRe = new RegExp(
      `<(?:img|video|audio|source)\\b[^>]*\\bsrc=["']${escaped}["'][^>]*\\/?>`,
      "gi",
    )

    for (const re of [mdImageRe, mdLinkRe, htmlPairedRe, htmlTagRe]) {
      next = next.replace(re, "")
    }

    // Collapse duplicate horizontal spaces left when an inline image/link is removed
    next = next.replace(/[ \t]{2,}/g, (match, offset, full) => {
      const before = full.slice(0, offset)
      const lineStart = before.lastIndexOf("\n") + 1
      return offset === lineStart ? match : " "
    })
    next = next.replace(/[ \t]+$/gm, "")
    return next
  }

  const transformed = mapNonCodeMarkdownSegments(content, stripRef)
  return transformed.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "")
}

function updateAttachmentRefsInMarkdown(
  content: string,
  oldUrl: string,
  newUrl: string,
  nextLabel?: string,
): string {
  const fromUrl = oldUrl.trim()
  const toUrl = newUrl.trim()
  if (!content || !fromUrl || !toUrl) return content
  const escaped = escapeRegExp(fromUrl)

  const rewrite = (segment: string) => {
    let next = segment

    const mdImageRe = new RegExp(`!\\[([^\\]]*)\\]\\(${escaped}((?:\\s+"[^"]*")?)\\)`, "g")
    next = next.replace(mdImageRe, (_, alt: string, titleSuffix: string) => {
      const parsed = parseImageAlt(alt)
      const label = nextLabel?.trim() ? formatImageAlt(nextLabel.trim(), parsed.size) : alt
      return `![${label}](${toUrl}${titleSuffix ?? ""})`
    })

    const mdLinkRe = new RegExp(`(?<!!)\\[([^\\]]*)\\]\\(${escaped}((?:\\s+"[^"]*")?)\\)`, "g")
    next = next.replace(mdLinkRe, (_, label: string, titleSuffix: string) => {
      const finalLabel = nextLabel?.trim() ? nextLabel.trim() : label
      return `[${finalLabel}](${toUrl}${titleSuffix ?? ""})`
    })

    const htmlTagRe = new RegExp(
      `(<(?:img|video|audio|source)\\b[^>]*\\bsrc=)(["'])${escaped}\\2([^>]*>)`,
      "gi",
    )
    next = next.replace(htmlTagRe, (_, prefix: string, quote: string, suffix: string) => {
      let tag = `${prefix}${quote}${toUrl}${quote}${suffix}`
      if (nextLabel?.trim() && /^<img\b/i.test(tag)) {
        const cleanAlt = nextLabel.trim().replace(/"/g, "&quot;")
        if (/\balt=(["'])[^"']*\1/i.test(tag)) {
          tag = tag.replace(/\balt=(["'])[^"']*\1/i, `alt="${cleanAlt}"`)
        }
      }
      return tag
    })

    if (fromUrl !== toUrl && next.includes(fromUrl)) {
      next = next.split(fromUrl).join(toUrl)
    }
    return next
  }

  return mapNonCodeMarkdownSegments(content, rewrite)
}

/** Rename an attachment's label/alt and URL across Markdown/HTML references (outside fenced code blocks). */
export function renameAttachmentRefInMarkdown(
  content: string,
  oldUrl: string,
  newUrl: string,
  newFilename: string,
): string {
  return updateAttachmentRefsInMarkdown(content, oldUrl, newUrl, newFilename)
}

/** Replace an attachment's URL (and optionally label/alt) across Markdown/HTML references. */
export function replaceAttachmentRefInMarkdown(
  content: string,
  oldUrl: string,
  newUrl: string,
  newFilename?: string,
): string {
  return updateAttachmentRefsInMarkdown(content, oldUrl, newUrl, newFilename)
}
