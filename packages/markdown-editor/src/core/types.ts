import type { LinkDetailEntry } from "./link-details.js"

/** A stored file as the app's storage reports it. */
export interface EditorAsset {
  /** Opaque id the app's server understands (e.g. the object key). */
  id: string
  url: string
  filename: string
  mime?: string
  size?: number | null
  width?: number | null
  height?: number | null
  thumbnailUrl?: string | null
}

export type EditorAction = "upload" | "import" | "rename" | "replace" | "delete"

/**
 * Optional permission hook. Return false to hide/disable an action. Defaults to
 * allow; the server must still enforce its own policy (see `server/` hooks).
 */
export type EditorCan = (action: EditorAction, asset?: EditorAsset) => boolean

/**
 * Storage adapter. Only `upload` is needed for plain uploads; the rest unlock
 * opt-in features (attachments tab, paste image upload, link previews).
 */
export interface EditorAttachmentAdapter {
  upload(file: File, options?: { signal?: AbortSignal }): Promise<EditorAsset>
  /** Server fetches a remote image and stores it (pasteImageUpload). */
  importUrl?(url: string, options?: { signal?: AbortSignal }): Promise<EditorAsset>
  /** Metadata for URLs in the document; unknown URLs are simply omitted. */
  resolve?(urls: string[]): Promise<Record<string, EditorAsset>>
  /** Copy to a new filename; returns the new asset. The old one is removed on commit. */
  rename?(asset: EditorAsset, filename: string): Promise<EditorAsset>
  /** Delete from storage. Called on commit (or immediately for this session's uploads). */
  remove?(asset: EditorAsset): Promise<void>
  /** Title / description / image for a link (linkPreview). */
  unfurl?(url: string): Promise<Omit<LinkDetailEntry, "url"> | null>
}

export type EditorNoticeKind = "success" | "info" | "warning" | "error"
export type EditorNotice = (kind: EditorNoticeKind, message: string) => void

export interface EditorLabels {
  write: string
  preview: string
  attachments: string
  /** Accessible name of the formatting toolbar. */
  toolbar: string
  /** Accessible name of the mentions popup. */
  suggestions: string
}

export const DEFAULT_LABELS: EditorLabels = {
  write: "Write",
  preview: "Preview",
  attachments: "Attachments",
  toolbar: "Formatting",
  suggestions: "Suggestions",
}

/** Ids of the default toolbar buttons (plus those added by opt-in features). */
export type ToolbarButtonId =
  | "heading"
  | "bold"
  | "italic"
  | "strikethrough"
  | "quote"
  | "code"
  | "link"
  | "bulletedList"
  | "numberedList"
  | "taskList"
  | "attach"
  | "table"
  | "sortRows"
  | "embed"

export interface ToolbarConfig {
  /** Default toolbar buttons to hide, e.g. `["code", "strikethrough", "taskList"]`. */
  hide?: readonly ToolbarButtonId[]
}

/** Default image types for uploads: raster images only (no SVG: it can carry script). */
export const DEFAULT_ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const
