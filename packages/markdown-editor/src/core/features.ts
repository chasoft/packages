/**
 * Opt-in feature flags. Every flag defaults to false: an app gets the basic editor
 * (toolbar, Write/Preview, plain upload when an `upload` adapter is given) unless it
 * opts in. Pass the SAME flags to the renderer (`prepareMarkdown` / `finishHtml` /
 * `sanitizePolicy`) so the preview matches what the app publishes.
 */
export interface EditorFeatures {
  /** Paste rich HTML (docs, web pages) as Markdown. */
  richPaste: boolean
  /** Table toolbar, table menu (rows/cols/align/sort) and Tab navigation. */
  tables: boolean
  /** `![alt|small](url)` / `![alt|320](url)` image sizing + hover menu. */
  imageSize: boolean
  /** `@[embed](url)` iframes for allowlisted providers only. */
  embeds: boolean
  /** `:::link-details[url]` blocks + "Get link details" (needs adapter.unfurl). */
  linkPreview: boolean
  /** Attachments tab: list, rename, replace, remove (needs adapter.resolve/rename/remove). */
  attachments: boolean
  /** Upload images inside pasted HTML to the app's storage (needs adapter.importUrl or upload). */
  pasteImageUpload: boolean
}

export type EditorFeatureFlags = Partial<EditorFeatures>

export const BASIC_FEATURES: Readonly<EditorFeatures> = Object.freeze({
  richPaste: false,
  tables: false,
  imageSize: false,
  embeds: false,
  linkPreview: false,
  attachments: false,
  pasteImageUpload: false,
})

export function resolveFeatures(flags?: EditorFeatureFlags | null): EditorFeatures {
  return { ...BASIC_FEATURES, ...(flags ?? {}) }
}
