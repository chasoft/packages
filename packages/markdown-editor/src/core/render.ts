/**
 * Renderer-agnostic pipeline for the editor's opt-in syntax. Works with any
 * Markdown renderer (markdown-it, marked, remark):
 *
 *   const prepared = prepareMarkdown(source, features)
 *   const html = finishHtml(yourRenderer(prepared.markdown), prepared)
 *   const safe = yourSanitizer(html) // extended with sanitizePolicy(features)
 *
 * With every feature off, prepareMarkdown/finishHtml return their input unchanged,
 * so stored Markdown renders exactly as it did before.
 */
import {
  DEFAULT_EMBED_PROVIDERS,
  EMBED_LINE_RE,
  type EmbedProvider,
  isAllowedEmbedSrc,
  renderEmbedHtml,
} from "./embeds.js"
import type { EditorFeatureFlags } from "./features.js"
import { resolveFeatures } from "./features.js"
import { applyImageSizesToHtml, clampFreeWidth, markImageSizes } from "./image-size.js"
import {
  enrichRenderedLinksHtml,
  type LinkDetailEntry,
  parseAndStripLinkDetails,
} from "./link-details.js"

export interface RenderOptions {
  features?: EditorFeatureFlags | null
  embedProviders?: readonly EmbedProvider[]
}

export interface PreparedMarkdown {
  markdown: string
  linkDetails: LinkDetailEntry[]
  embeds: Array<{ token: string; url: string }>
  options: RenderOptions
}

const FENCE_SPLIT_RE =
  /(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n {0,3}(?:```|~~~)[ \t]*(?=\n|$)|$))/gm

function randomNonce(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function prepareMarkdown(source: string, options: RenderOptions = {}): PreparedMarkdown {
  const f = resolveFeatures(options.features)
  let markdown = source
  let linkDetails: LinkDetailEntry[] = []
  const embeds: PreparedMarkdown["embeds"] = []

  if (f.linkPreview && markdown.includes(":::link-details[")) {
    const parsed = parseAndStripLinkDetails(markdown)
    markdown = parsed.cleanedMarkdown
    linkDetails = parsed.detailsList
  }
  if (f.imageSize) markdown = markImageSizes(markdown)
  if (f.embeds && markdown.includes("@[")) {
    const nonce = randomNonce()
    markdown = markdown
      .split(FENCE_SPLIT_RE)
      .map((part, i) =>
        i % 2 === 1
          ? part
          : part.replace(EMBED_LINE_RE, (line, url: string) => {
              if (!renderEmbedHtml(url, options.embedProviders)) return line
              const token = `MDEMBED${nonce}X${embeds.length}`
              embeds.push({ token, url })
              return `\n${token}\n`
            }),
      )
      .join("")
  }
  return { markdown, linkDetails, embeds, options }
}

export function finishHtml(html: string, prepared: PreparedMarkdown): string {
  const f = resolveFeatures(prepared.options.features)
  let out = html
  for (const { token, url } of prepared.embeds) {
    const iframe = renderEmbedHtml(url, prepared.options.embedProviders) ?? ""
    out = out.replace(new RegExp(`<p>\\s*${token}\\s*</p>`, "g"), iframe).replaceAll(token, "")
  }
  if (f.linkPreview && prepared.linkDetails.length > 0) {
    out = enrichRenderedLinksHtml(out, prepared.linkDetails)
  }
  if (f.imageSize) out = applyImageSizesToHtml(out)
  return out
}

/** Convenience: prepare → render → finish with any sync renderer. */
export function renderWithFeatures(
  source: string,
  render: (markdown: string) => string,
  options: RenderOptions = {},
): string {
  const prepared = prepareMarkdown(source, options)
  return finishHtml(render(prepared.markdown), prepared)
}

const IFRAME_ATTRS = new Set([
  "src",
  "allow",
  "allowfullscreen",
  "loading",
  "title",
  "class",
  "sandbox",
  "referrerpolicy",
])
const LINK_DATA_ATTRS = [
  "data-link-details",
  "data-link-title",
  "data-link-description",
  "data-link-image",
]

export interface SanitizePolicy {
  /** Extra tags to allow (e.g. DOMPurify ADD_TAGS). */
  tags: string[]
  /** Extra attributes to allow (e.g. DOMPurify ADD_ATTR). */
  attrs: string[]
  /** Run on every element after attribute sanitizing (DOMPurify `afterSanitizeAttributes`). */
  afterSanitizeAttributes: (node: Element) => void
}

/**
 * What the sanitizer must additionally allow for the enabled features — and nothing
 * more. Iframes survive only with an exact allowlisted embed src and get a sandbox.
 */
export function sanitizePolicy(options: RenderOptions = {}): SanitizePolicy {
  const f = resolveFeatures(options.features)
  const providers = options.embedProviders ?? DEFAULT_EMBED_PROVIDERS
  const tags: string[] = []
  const attrs: string[] = []
  if (f.embeds) {
    tags.push("iframe")
    attrs.push("allow", "allowfullscreen", "loading", "title", "class", "src")
  }
  if (f.imageSize) attrs.push("width")
  if (f.linkPreview) attrs.push(...LINK_DATA_ATTRS)

  return {
    tags,
    attrs,
    afterSanitizeAttributes(node) {
      const tag = node.tagName
      if (tag === "IFRAME") {
        const src = node.getAttribute("src") ?? ""
        if (!f.embeds || !isAllowedEmbedSrc(src, providers)) {
          node.remove()
          return
        }
        for (const attr of [...node.attributes]) {
          if (!IFRAME_ATTRS.has(attr.name)) node.removeAttribute(attr.name)
        }
        node.setAttribute(
          "sandbox",
          "allow-scripts allow-same-origin allow-presentation allow-popups",
        )
        node.setAttribute("referrerpolicy", "strict-origin-when-cross-origin")
        node.setAttribute("loading", "lazy")
        return
      }
      for (const name of ["allow", "allowfullscreen", "loading"]) node.removeAttribute(name)
      if (node.hasAttribute("width")) {
        const n = Number(node.getAttribute("width"))
        if (tag !== "IMG" || !f.imageSize || !Number.isInteger(n) || n !== clampFreeWidth(n)) {
          node.removeAttribute("width")
        }
      }
      for (const name of LINK_DATA_ATTRS) {
        if (!node.hasAttribute(name)) continue
        if (tag !== "A" || !f.linkPreview) {
          node.removeAttribute(name)
          continue
        }
        if (name === "data-link-image" && !/^https:\/\//i.test(node.getAttribute(name) ?? "")) {
          node.removeAttribute(name)
        }
      }
    },
  }
}
