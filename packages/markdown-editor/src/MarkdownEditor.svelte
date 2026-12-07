<script lang="ts" generics="Item">
  /**
   * App-agnostic Carta Markdown editor. See README.md for the API.
   *
   * Basic by default (toolbar, Write/Preview, plain upload when `adapter` is set);
   * everything else is opt-in through `features`. Preview goes through the app's
   * `render` (preferred: the same function that publishes) or Carta + `sanitize`.
   */
  import { onMount, tick } from "svelte"
  import type { Attachment } from "svelte/attachments"
  import { SvelteMap, SvelteSet } from "svelte/reactivity"
  import { Carta, MarkdownEditor as CartaMarkdownEditor, type InputEnhancer, type Plugin } from "carta-md"
  import { attachment } from "@cartamd/plugin-attachment"
  import { code } from "@cartamd/plugin-code"
  import { slash } from "@cartamd/plugin-slash"
  import { type EmbedProvider, extractIframeSrc, resolveEmbed } from "./core/embeds.js"
  import { type EditorFeatureFlags, resolveFeatures } from "./core/features.js"
  import { finishHtml, prepareMarkdown } from "./core/render.js"
  import {
    DEFAULT_ACCEPT,
    DEFAULT_LABELS,
    type EditorAction,
    type EditorAsset,
    type EditorAttachmentAdapter,
    type EditorCan,
    type EditorLabels,
    type EditorNotice,
    type ToolbarButtonId,
    type ToolbarConfig,
  } from "./core/types.js"
  import {
    classifyAttachmentCategory,
    extractAttachmentRefs,
    formatAttachmentExtLabel,
    removeAttachmentRefFromMarkdown,
    renameAttachmentRefInMarkdown,
    replaceAttachmentRefInMarkdown,
  } from "./core/attachment-refs.js"
  import { findMentionMatch, type MentionConfig } from "./core/mentions.js"
  import { convertClipboardHtmlToMarkdown } from "./core/clipboard-html.js"
  import {
    type EditorLinkMatch,
    findMarkdownLinksInText,
    hasLinkDetailsForLink,
    type LinkDetailEntry,
    upsertLinkDetailsBlock,
  } from "./core/link-details.js"
  import {
    clearEditorHoveredLinkHighlight,
    findTextRangeInElement,
    setEditorHoveredLinkHighlight,
    supportsCssHighlights,
  } from "./core/link-highlight.js"
  import { computeEditorLinkActionPosition, type LinkMenuRect } from "./core/link-menu.js"
  import { createLinkHoverController, type LinkHoverTarget } from "./core/link-preview.js"
  import {
    IMAGE_SIZE_PRESET_NAMES,
    IMAGE_SIZE_PRESETS,
    MAX_FREE_IMAGE_WIDTH,
    MIN_FREE_IMAGE_WIDTH,
    type EditorImageMatch,
    type ImageSize,
    clampFreeWidth,
    findMarkdownImagesInText,
    setImageSizeInText,
  } from "./core/image-size.js"
  import { sortSelectedRows } from "./core/sort-rows.js"
  import LinkHoverCard from "./LinkHoverCard.svelte"
  import AttachmentsPanel, { type EditorAttachmentItem } from "./AttachmentsPanel.svelte"
  import EmbedIcon from "./icons/EmbedIcon.svelte"
  import SortRowsIcon from "./icons/SortRowsIcon.svelte"
  import TableIcon from "./icons/TableIcon.svelte"
  import { toggleNumberedListLines } from "./core/list.js"
  import {
    type CellPrefixKind,
    type TableAlign,
    type TableModel,
    type TableOpResult,
    commitTable,
    createTableText,
    deleteColumn,
    deleteRow,
    findTableAt,
    fixTable,
    insertColumn,
    insertRow,
    insertTableLineBreak,
    moveColumn,
    moveRow,
    nextCell,
    removeTable,
    setColumnAlign,
    sortByColumn,
    textToTableText,
    toggleTableCellPrefix,
  } from "./core/table.js"

  import "carta-md/default.css"
  import "@cartamd/plugin-attachment/default.css"
  import "@cartamd/plugin-code/default.css"
  import "@cartamd/plugin-slash/default.css"

  type ResolvedEditorMediaAsset = EditorAsset & { isSharedElsewhere?: boolean }
  type UploadedMediaAsset = EditorAsset
  type SlashSnippet = NonNullable<NonNullable<Parameters<typeof slash>[0]>["snippets"]>[number]
  type MutableAction = { action: (input: InputEnhancer) => void }

  interface Props {
    id?: string
    /** When set, renders a hidden input for native form POST. */
    name?: string
    value?: string
    placeholder?: string
    minHeight?: string
    label?: string
    required?: boolean
    disabled?: boolean
    /** Opt-in features; all default to false (basic editor). */
    features?: EditorFeatureFlags
    /** Storage adapter. `upload` enables paperclip/drop/paste upload; the rest unlock features. */
    adapter?: EditorAttachmentAdapter
    /** Optional permission hook; defaults to allow. Server must enforce its own policy. */
    can?: EditorCan
    /** App's publish renderer (Markdown -> safe HTML). Preferred: preview = published. */
    render?: (markdown: string) => string | Promise<string>
    /** Sanitizer for Carta's built-in renderer, used when `render` is not given. */
    sanitize?: (html: string) => string
    /** Embed allowlist for the built-in renderer + paste (default: YouTube). */
    embedProviders?: readonly EmbedProvider[]
    /** Upload MIME types (default png/jpeg/webp/gif). */
    accept?: readonly string[]
    labels?: Partial<EditorLabels>
    /** Toast hook for success / info / warning / error messages. */
    onNotice?: EditorNotice
    /** Queue deletes/renames of already-saved files until `commitAttachmentChanges()`. Default true. */
    deferCleanup?: boolean
    onAttachmentsChanged?: () => void
    /** Fires when focus leaves the editor (not when moving inside it). */
    onblur?: () => void
    "aria-describedby"?: string
    /** Accessible name for the textarea when `label` is not used. */
    ariaLabel?: string
    /** Id(s) of element(s) that name the textarea; wins over `label`. */
    ariaLabelledby?: string
    /** Choose which default toolbar buttons are shown. Default: all. */
    toolbar?: ToolbarConfig
    /**
     * Whether Tab inserts an indent (default `true`). Set `false` so Tab moves focus
     * (Escape then Tab always does). Read once when the editor mounts. Inside a table
     * with `tables` on, Tab still moves between cells.
     */
    tabIndents?: boolean
    /** Trigger autocomplete, e.g. `@name`. The app supplies search, insert and label. */
    mentions?: MentionConfig<Item>
    "aria-invalid"?: "true" | "false" | undefined
    class?: string
  }

  let {
    id: idProp,
    name,
    value = $bindable(""),
    placeholder,
    minHeight = "12rem",
    label,
    required = false,
    disabled = false,
    features,
    adapter,
    can,
    render,
    sanitize,
    embedProviders,
    accept = DEFAULT_ACCEPT,
    labels,
    onNotice,
    deferCleanup = true,
    onAttachmentsChanged,
    onblur,
    "aria-describedby": ariaDescribedBy,
    ariaLabel,
    ariaLabelledby,
    toolbar,
    tabIndents = true,
    mentions,
    "aria-invalid": ariaInvalid,
    class: className = "",
  }: Props = $props()

  const f = $derived(resolveFeatures(features))
  const text = $derived({ ...DEFAULT_LABELS, ...(labels ?? {}) })
  function allow(action: EditorAction, asset?: EditorAsset): boolean {
    return !disabled && (can ? can(action, asset) : true)
  }
  const enableAttachment = $derived(!!adapter && allow("upload"))
  const enableAttachmentsTab = $derived(f.attachments && !!adapter)
  const enableLinkDetails = $derived(f.linkPreview && !!adapter?.unfurl)
  const deferExistingAttachmentCleanup = $derived(deferCleanup)
  const toast = {
    success: (m: string) => onNotice?.("success", m),
    info: (m: string) => onNotice?.("info", m),
    warning: (m: string) => onNotice?.("warning", m),
    error: (m: string) => onNotice?.("error", m),
  }

  function handleFocusOut(event: FocusEvent) {
    if (!onblur) return
    const next = event.relatedTarget as Node | null
    if (next && (event.currentTarget as Node).contains(next)) return
    onblur()
  }

  function markdownForMedia(filename: string, url: string, mime: string): string {
    const safeName = filename.replace(/[[\]]/g, "")
    return mime.startsWith("image/") ? `![${safeName}](${url})` : `[${safeName}](${url})`
  }

  type EditorTab = "write" | "preview" | "attachments"
  interface PendingDelete {
    assetId: string
    url: string
    filename: string
  }
  interface PendingRename {
    assetId: string
    originalUrl: string
    currentUrl: string
    filename: string
    stagedStoragePath: string
  }

  let rootEl = $state<HTMLDivElement | null>(null)
  const generatedId = $props.id()
  const fieldId = $derived(idProp ?? generatedId)
  const writeTabId = $derived(`${fieldId}-tab-write`)
  const previewTabId = $derived(`${fieldId}-tab-preview`)
  const attachmentsTabId = $derived(`${fieldId}-tab-attachments`)
  const overflowMenuId = $derived(`${fieldId}-toolbar-overflow`)
  let pasteUploadProgress = $state<{ done: number; total: number; percent: number } | null>(null)
  let pasteUploadController: AbortController | null = null

  let activeTab = $state<EditorTab>("write")
  const sessionUploadedUrls = new SvelteSet<string>()
  const sessionLinkPreviewAssets = new SvelteMap<string, string>()
  let resolvedAssets = $state<Record<string, ResolvedEditorMediaAsset>>({})
  let pendingDeletes = $state<PendingDelete[]>([])
  let pendingRenames = $state<PendingRename[]>([])
  let isResolvingAttachments = $state(false)
  let busyAttachmentUrl = $state<string | null>(null)
  const resolvingUrls: Record<string, true> = {}

  interface EditorLinkActionState {
    link: EditorLinkMatch
    rect: { top: number; bottom: number; left: number; right: number }
    paneRight: number
    isEndOfLine: boolean
    hasExisting: boolean
    trigger: "hover" | "caret"
  }

  let editorLinkAction = $state<EditorLinkActionState | null>(null)
  let linkActionPopoverEl = $state<HTMLDivElement | null>(null)
  let isFetchingLinkDetails = $state(false)
  let previewHoverTarget = $state<LinkHoverTarget | null>(null)

  const editorLinks = $derived(findMarkdownLinksInText(value))

  const editorLinkActionPos = $derived.by(() => {
    if (!editorLinkAction || typeof window === "undefined") return null
    return computeEditorLinkActionPosition(
      editorLinkAction.rect,
      { width: window.innerWidth, height: window.innerHeight },
      {
        paneRight: editorLinkAction.paneRight,
        isEndOfLine: editorLinkAction.isEndOfLine,
        preferInlineRight: editorLinkAction.trigger === "hover",
      },
    )
  })

  const previewHoverController = createLinkHoverController({
    isDisabled: () => activeTab === "attachments" || !f.linkPreview,
    onChange: (target) => {
      previewHoverTarget = target
    },
  })

  $effect(() => {
    const el = linkActionPopoverEl
    if (!el || typeof el.showPopover !== "function") return
    if (editorLinkAction) {
      try {
        if (!el.matches(":popover-open")) el.showPopover()
      } catch {}
    } else {
      isPointerInsideLinkAction = false
      try {
        if (el.matches(":popover-open")) el.hidePopover()
      } catch {}
    }
  })

  function clearFallbackHighlightLayer() {
    rootEl?.querySelectorAll(".markdown-editor__link-highlight-layer").forEach((layer) => {
      layer.replaceChildren()
    })
  }

  function clearHoveredLinkHighlight() {
    clearEditorHoveredLinkHighlight(fieldId)
    clearFallbackHighlightLayer()
  }

  function syncHoveredLinkHighlight() {
    if (!enableLinkDetails || activeTab !== "write" || !editorLinkAction || !rootEl) {
      clearHoveredLinkHighlight()
      return
    }

    const inputPane = rootEl.querySelector<HTMLElement>(".carta-input")
    const highlightEl = inputPane?.querySelector<HTMLElement>(".carta-highlight")
    if (!inputPane || !highlightEl || getComputedStyle(inputPane).display === "none") {
      clearHoveredLinkHighlight()
      return
    }

    const normalizedVal = value.replace(/\r\n/g, "\n")
    const range = findTextRangeInElement(
      highlightEl,
      normalizedVal,
      editorLinkAction.link.start,
      editorLinkAction.link.end,
    )
    if (!range) {
      clearHoveredLinkHighlight()
      return
    }

    if (supportsCssHighlights()) {
      clearFallbackHighlightLayer()
      setEditorHoveredLinkHighlight(fieldId, range, editorLinkAction.hasExisting)
      return
    }

    const wrapperEl = inputPane.querySelector<HTMLElement>(".carta-input-wrapper")
    if (!wrapperEl) {
      clearFallbackHighlightLayer()
      return
    }

    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    if (rects.length === 0) {
      clearFallbackHighlightLayer()
      return
    }

    let layerEl = wrapperEl.querySelector<HTMLDivElement>(":scope > .markdown-editor__link-highlight-layer")
    if (!layerEl) {
      layerEl = document.createElement("div")
      layerEl.className = "markdown-editor__link-highlight-layer"
      layerEl.setAttribute("aria-hidden", "true")
      wrapperEl.prepend(layerEl)
    }

    const wrapperRect = wrapperEl.getBoundingClientRect()
    const fragment = document.createDocumentFragment()
    for (const rect of rects) {
      const box = document.createElement("span")
      box.className = "markdown-editor__link-highlight-box"
      if (editorLinkAction.hasExisting) {
        box.dataset.hasDetails = "true"
      }
      box.style.left = `${rect.left - wrapperRect.left}px`
      box.style.top = `${rect.top - wrapperRect.top}px`
      box.style.width = `${rect.width}px`
      box.style.height = `${rect.height}px`
      fragment.append(box)
    }
    layerEl.replaceChildren(fragment)
  }

  $effect(() => {
    editorLinkAction
    activeTab
    value
    enableLinkDetails
    syncHoveredLinkHighlight()
    return () => {
      clearHoveredLinkHighlight()
    }
  })

  const extractedRefs = $derived(enableAttachmentsTab ? extractAttachmentRefs(value) : [])

  const attachmentItems = $derived.by((): EditorAttachmentItem[] => {
    if (!enableAttachmentsTab) return []
    return extractedRefs.map((ref) => {
      const asset = resolvedAssets[ref.url]
      const pendingRename = pendingRenames.find((r) => r.currentUrl === ref.url)
      const filename = pendingRename?.filename ?? asset?.filename ?? ref.filename
      const mime = asset?.mime ?? ref.mime ?? ""
      return {
        url: ref.url,
        filename,
        extLabel: formatAttachmentExtLabel(filename || ref.url, mime),
        category: classifyAttachmentCategory(filename || ref.url, mime),
        mime,
        assetId: asset?.id ?? null,
        thumbnailUrl: asset?.thumbnailUrl ?? null,
        size: asset?.size ?? null,
        width: asset?.width ?? null,
        height: asset?.height ?? null,
        isSessionUpload: sessionUploadedUrls.has(ref.url),
        isSharedElsewhere: asset?.isSharedElsewhere ?? false,
        isRenamedPendingSave: Boolean(pendingRename),
      }
    })
  })

  const pendingChangesCount = $derived(pendingDeletes.length + pendingRenames.length)

  function recordSessionUpload(asset: UploadedMediaAsset) {
    if (!asset.url) return
    sessionUploadedUrls.add(asset.url)

    if (asset.id) {
      resolvedAssets = {
        ...resolvedAssets,
        [asset.url]: {
          id: asset.id,
          filename: asset.filename || "attachment",
          url: asset.url,
          thumbnailUrl: asset.thumbnailUrl ?? null,
          mime: asset.mime || "",
          size: asset.size ?? 0,
          width: asset.width ?? null,
          height: asset.height ?? null,
          isSharedElsewhere: false,
        },
      }
    }
  }

  export function trackSessionUpload(asset: UploadedMediaAsset) {
    recordSessionUpload(asset)
  }

  export function resetAttachmentSession() {
    activeTab = "write"
    sessionUploadedUrls.clear()
    sessionLinkPreviewAssets.clear()
    isPointerInsideLinkAction = false
    clearHideLinkActionTimer()
    clearSwitchLinkActionTimer()
    editorLinkAction = null
    previewHoverController.dismiss()
    pendingDeletes = []
    pendingRenames = []
    for (const key of Object.keys(resolvingUrls)) {
      delete resolvingUrls[key]
    }
    attemptedResolveUrls.clear()
  }

  export function hasPendingAttachmentChanges(): boolean {
    return pendingDeletes.length > 0 || pendingRenames.length > 0
  }

  /** URLs already asked about; adapters omit unknown URLs, so never re-ask (avoids a resolve loop). */
  const attemptedResolveUrls = new Set<string>()

  async function resolveUrlsMetadata(urls: string[]) {
    const unique = urls.filter((u) => u && !resolvingUrls[u] && !attemptedResolveUrls.has(u))
    if (unique.length === 0 || !adapter?.resolve) return

    for (const u of unique) {
      resolvingUrls[u] = true
      attemptedResolveUrls.add(u)
    }
    isResolvingAttachments = true
    try {
      const assets = await adapter.resolve(unique)
      resolvedAssets = { ...resolvedAssets, ...assets }
    } catch {
      // Best-effort metadata enrichment; the panel still lists parsed markdown refs.
    } finally {
      for (const u of unique) delete resolvingUrls[u]
      isResolvingAttachments = Object.keys(resolvingUrls).length > 0
    }
  }

  $effect(() => {
    if (!enableAttachmentsTab) return
    const missing = extractedRefs
      .map((ref) => ref.url)
      .filter((url) => !resolvedAssets[url] && !resolvingUrls[url] && !attemptedResolveUrls.has(url))
    if (missing.length > 0) {
      void resolveUrlsMetadata(missing)
    }
  })

  function assetById(assetId: string): EditorAsset {
    return (
      Object.values(resolvedAssets).find((a) => a.id === assetId) ?? {
        id: assetId,
        url: "",
        filename: "",
      }
    )
  }

  async function deleteAssetOnServer(
    assetId: string,
  ): Promise<{ deleted: boolean; isShared: boolean; error?: string }> {
    const asset = assetById(assetId)
    if (!adapter?.remove || !allow("delete", asset)) {
      return { deleted: false, isShared: false, error: "Not allowed to delete files" }
    }
    try {
      await adapter.remove(asset)
      return { deleted: true, isShared: false }
    } catch (error) {
      return { deleted: false, isShared: false, error: error instanceof Error ? error.message : "Delete failed" }
    }
  }

  /** Drop a staged rename copy (cancel). */
  async function abortRenameOnServer(_assetId: string, stagedId: string) {
    try {
      await adapter?.remove?.(assetById(stagedId))
    } catch {
      // Ignore best-effort cleanup errors.
    }
  }

  /** Finalize staged renames: delete the originals that are no longer referenced. */
  export async function commitPendingRenames(): Promise<boolean> {
    if (pendingRenames.length === 0) return true
    const queue = [...pendingRenames]
    pendingRenames = []
    for (const entry of queue) {
      if (value.includes(entry.originalUrl)) continue
      await deleteAssetOnServer(entry.assetId)
    }
    return true
  }

  export async function commitPendingDeletes(): Promise<void> {
    const queue = [...pendingDeletes]
    pendingDeletes = []

    if (queue.length > 0) {
      const currentUrls = extractAttachmentRefs(value).map((r) => r.url)
      for (const entry of queue) {
        if (currentUrls.includes(entry.url)) continue
        await deleteAssetOnServer(entry.assetId)
      }
    }
  }

  /** Call after the host saved the document: deletes replaced/removed/renamed-away files. */
  export async function commitAttachmentChanges(): Promise<boolean> {
    const renamed = await commitPendingRenames()
    await commitPendingDeletes()
    return renamed
  }

  export async function discardPendingAttachmentChanges(
    options: { keepUrls?: string[] } = {},
  ): Promise<void> {
    const keepUrls = options.keepUrls ?? []
    const renamesToAbort = [...pendingRenames]
    const sessionUrlsToClean = Array.from(sessionUploadedUrls)
    const previewAssetsToClean = Array.from(sessionLinkPreviewAssets.entries())

    pendingRenames = []
    pendingDeletes = []
    sessionUploadedUrls.clear()
    sessionLinkPreviewAssets.clear()

    await Promise.all(
      renamesToAbort.map((entry) => abortRenameOnServer(entry.assetId, entry.stagedStoragePath)),
    )

    for (const url of sessionUrlsToClean) {
      if (keepUrls.includes(url)) continue
      const asset = resolvedAssets[url]
      if (asset?.id) {
        await deleteAssetOnServer(asset.id)
      }
    }

    for (const [previewUrl, assetId] of previewAssetsToClean) {
      if (keepUrls.includes(previewUrl)) continue
      await deleteAssetOnServer(assetId)
    }
  }

  function queuePendingDelete(assetId: string, url: string, filename: string) {
    if (pendingDeletes.some((d) => d.assetId === assetId)) return
    pendingDeletes = [...pendingDeletes, { assetId, url, filename }]
  }

  async function handleRemoveAttachment(item: EditorAttachmentItem) {
    busyAttachmentUrl = item.url
    try {
      value = removeAttachmentRefFromMarkdown(value, item.url)

      if (!item.assetId) {
        toast.success("Attachment link removed from the document")
        onAttachmentsChanged?.()
        return
      }

      if (item.isSessionUpload) {
        sessionUploadedUrls.delete(item.url)

        const { deleted, isShared, error } = await deleteAssetOnServer(item.assetId)
        if (deleted) {
          toast.success("Attachment removed and deleted")
        } else if (isShared) {
          toast.info("Removed from the document (file kept because something else uses it)")
        } else if (error) {
          toast.warning(`Removed from the document, but storage cleanup failed: ${error}`)
        }
        onAttachmentsChanged?.()
        return
      }

      if (deferExistingAttachmentCleanup) {
        const staged = pendingRenames.find((r) => r.assetId === item.assetId)
        if (staged) {
          pendingRenames = pendingRenames.filter((r) => r.assetId !== item.assetId)
          await abortRenameOnServer(staged.assetId, staged.stagedStoragePath)
          queuePendingDelete(item.assetId, staged.originalUrl, item.filename)
        } else {
          queuePendingDelete(item.assetId, item.url, item.filename)
        }

        if (item.isSharedElsewhere) {
          toast.info("Removed from the document (file kept because something else uses it)")
        } else {
          toast.info("Removed from the document. Storage file will delete when you save.")
        }
      } else {
        const { deleted, isShared, error } = await deleteAssetOnServer(item.assetId)
        if (deleted) {
          toast.success("Attachment removed and deleted")
        } else if (isShared) {
          toast.info("Removed from editor (file kept because something else uses it)")
        } else if (error) {
          toast.warning(`Removed from editor, but storage cleanup failed: ${error}`)
        }
      }
      onAttachmentsChanged?.()
    } finally {
      busyAttachmentUrl = null
    }
  }

  async function handleRenameAttachment(item: EditorAttachmentItem, nextFilename: string) {
    busyAttachmentUrl = item.url
    try {
      if (!item.assetId || !adapter?.rename) {
        value = renameAttachmentRefInMarkdown(value, item.url, item.url, nextFilename)
        toast.success(`Renamed link label to ${nextFilename}`)
        onAttachmentsChanged?.()
        return
      }
      const existingStaged = pendingRenames.find((r) => r.stagedStoragePath === item.assetId)
      const source = existingStaged ? assetById(existingStaged.assetId) : assetById(item.assetId)
      if (!allow("rename", source)) {
        toast.error("You can't rename this file")
        return
      }

      let renamed: EditorAsset
      try {
        renamed = await adapter.rename({ ...source, url: existingStaged?.originalUrl ?? item.url }, nextFilename)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to rename attachment")
        return
      }

      value = renameAttachmentRefInMarkdown(value, item.url, renamed.url, renamed.filename)
      const prevResolved = resolvedAssets[item.url]
      const nextResolved = { ...resolvedAssets }
      delete nextResolved[item.url]
      nextResolved[renamed.url] = { ...(prevResolved ?? {}), ...renamed }
      resolvedAssets = nextResolved

      const shouldStage = deferExistingAttachmentCleanup && !item.isSessionUpload
      if (existingStaged) {
        // Renaming a staged copy again: drop the previous copy, keep the original queued.
        pendingRenames = pendingRenames.filter((r) => r !== existingStaged)
        if (existingStaged.stagedStoragePath !== renamed.id) {
          await abortRenameOnServer(existingStaged.assetId, existingStaged.stagedStoragePath)
        }
        if (renamed.id !== existingStaged.assetId) {
          pendingRenames = [...pendingRenames, { ...existingStaged, currentUrl: renamed.url, filename: renamed.filename, stagedStoragePath: renamed.id }]
        }
      } else if (renamed.id !== item.assetId) {
        if (shouldStage) {
          pendingRenames = [
            ...pendingRenames,
            {
              assetId: item.assetId,
              originalUrl: item.url,
              currentUrl: renamed.url,
              filename: renamed.filename,
              stagedStoragePath: renamed.id,
            },
          ]
        } else {
          if (item.isSessionUpload) {
            sessionUploadedUrls.delete(item.url)
            sessionUploadedUrls.add(renamed.url)
          }
          await deleteAssetOnServer(item.assetId)
        }
      }
      toast.success(shouldStage ? `Renamed to ${renamed.filename}. The old file is removed when you save.` : `Renamed to ${renamed.filename}`)
      onAttachmentsChanged?.()
    } finally {
      busyAttachmentUrl = null
    }
  }

  async function uploadAsset(file: File): Promise<{ url?: string; asset?: EditorAsset; error?: string }> {
    if (!adapter || !allow("upload")) return { error: "Uploads are not allowed here" }
    if (!accept.includes(file.type)) return { error: "Unsupported file type" }
    try {
      const asset = await adapter.upload(file)
      return { url: asset.url, asset }
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Upload failed" }
    }
  }

  async function handleReplaceAttachment(item: EditorAttachmentItem, file: File) {
    busyAttachmentUrl = item.url
    try {
      if (!allow("replace", item.assetId ? assetById(item.assetId) : undefined)) {
        toast.error("You can't replace this file")
        return
      }
      const uploadRes = await uploadAsset(file)
      if (!uploadRes.url) {
        toast.error(uploadRes.error || "Failed to upload replacement file")
        return
      }

      const uploadedAsset: UploadedMediaAsset = uploadRes.asset ?? {
        id: uploadRes.url,
        url: uploadRes.url,
        filename: file.name,
        mime: file.type,
        size: file.size,
      }
      recordSessionUpload(uploadedAsset)

      const newName = uploadedAsset.filename || file.name
      value = replaceAttachmentRefInMarkdown(value, item.url, uploadRes.url, newName)

      if (item.assetId) {
        if (item.isSessionUpload) {
          sessionUploadedUrls.delete(item.url)
          await deleteAssetOnServer(item.assetId)
        } else if (deferExistingAttachmentCleanup) {
          const staged = pendingRenames.find((r) => r.assetId === item.assetId)
          if (staged) {
            pendingRenames = pendingRenames.filter((r) => r.assetId !== item.assetId)
            await abortRenameOnServer(staged.assetId, staged.stagedStoragePath)
            queuePendingDelete(item.assetId, staged.originalUrl, item.filename)
          } else {
            queuePendingDelete(item.assetId, item.url, item.filename)
          }
        } else {
          await deleteAssetOnServer(item.assetId)
        }
      }

      toast.success(`Replaced with ${newName}`)
      onAttachmentsChanged?.()
    } finally {
      busyAttachmentUrl = null
    }
  }

  async function handleAddAttachmentFile(file: File) {
    const uploadRes = await uploadAsset(file)
    if (!uploadRes.url) {
      toast.error(uploadRes.error || "Upload failed")
      return
    }
    const uploadedAsset: UploadedMediaAsset = uploadRes.asset ?? {
      id: uploadRes.url,
      url: uploadRes.url,
      filename: file.name,
      mime: file.type,
      size: file.size,
    }
    recordSessionUpload(uploadedAsset)
    appendMarkdown(
      markdownForMedia(
        uploadedAsset.filename || file.name,
        uploadedAsset.url,
        uploadedAsset.mime || file.type || "application/octet-stream",
      ),
    )
    toast.success(`Attached ${uploadedAsset.filename || file.name}`)
    onAttachmentsChanged?.()
  }

  function selectEditorTab(next: EditorTab, focusEditor = true) {
    activeTab = next
    editorLinkAction = null
    previewHoverController.dismiss()
    if (next !== "write") {
      closeOverflowMenu()
    }
    if (next === "write" && focusEditor) {
      void tick().then(() => focus())
    }
  }

  function handleTabKeydown(event: KeyboardEvent, current: EditorTab) {
    // Only tabs that are rendered take part in arrow-key navigation.
    const order: EditorTab[] = enableAttachmentsTab
      ? ["write", "preview", "attachments"]
      : ["write", "preview"]
    const idx = order.indexOf(current)
    let nextIdx = -1
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % order.length
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + order.length) % order.length
    else if (event.key === "Home") nextIdx = 0
    else if (event.key === "End") nextIdx = order.length - 1
    if (nextIdx < 0) return

    event.preventDefault()
    const nextTab = order[nextIdx]
    if (!nextTab) return
    // Arrow keys keep focus on the tab (ARIA tabs pattern); only a click moves it into the editor.
    selectEditorTab(nextTab, false)
    const nextId =
      nextTab === "write" ? writeTabId : nextTab === "preview" ? previewTabId : attachmentsTabId
    // Carta moves focus into the textarea when the Write pane is shown again; take it back
    // once that has run so focus stays on the tab.
    void tick().then(() => queueMicrotask(() => document.getElementById(nextId)?.focus()))
  }

  function cancelPasteUpload() {
    pasteUploadController?.abort()
  }

  /** Focus the editor textarea synchronously (preserving mobile user gesture). */
  export function focus() {
    const textarea = rootEl?.querySelector<HTMLTextAreaElement>(
      ".carta-input textarea, .markdown-editor__fallback-input",
    )
    textarea?.focus()
  }

  /** Re-measure the textarea after the host becomes visible (e.g. a dialog opens). */
  export function resize() {
    const textarea = rootEl?.querySelector<HTMLTextAreaElement>(".carta-input textarea")
    const wrapper = rootEl?.querySelector<HTMLElement>(".carta-input-wrapper")
    if (!textarea || !wrapper) return
    textarea.style.height = "0"
    textarea.style.minHeight = "0"
    textarea.style.height = `${textarea.scrollHeight}px`
    textarea.style.minHeight = `${Math.max(wrapper.clientHeight, textarea.scrollHeight)}px`
  }

  /** Append markdown at the end of the current value (with a separating newline). */
  export function appendMarkdown(md: string) {
    const trimmed = md.trim()
    if (!trimmed) return
    const pad = value.length > 0 && !value.endsWith("\n") ? "\n" : ""
    value = `${value}${pad}${trimmed}\n`
  }



  /**
   * Carta’s textarea uses overflow:hidden (grows with content) and often traps
   * wheel events. Scroll the visible input/preview pane first; at the edges
   * (or when it can’t scroll), continue scrolling the page.
   */
  const wheelScrollChain: Attachment<HTMLDivElement> = (node) => {
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return
      const delta = event.deltaY
      if (delta === 0) return

      const pane = [...node.querySelectorAll<HTMLElement>(".carta-input, .carta-renderer")].find(
        (el) => getComputedStyle(el).display !== "none",
      )
      if (!pane || !pane.contains(event.target as Node)) return

      const maxScroll = pane.scrollHeight - pane.clientHeight
      if (maxScroll > 0) {
        const before = pane.scrollTop
        const next = Math.min(maxScroll, Math.max(0, before + delta))
        if (next !== before) {
          pane.scrollTop = next
          event.preventDefault()
          return
        }
      }

      // At the scroll edge (or when the pane doesn't overflow), let native
      // scrolling handle any scrollable ancestor (e.g. modal dialog-body) or window.
    }

    node.addEventListener("wheel", onWheel, { passive: false })
    return () => node.removeEventListener("wheel", onWheel)
  }

  /**
   * Carta’s Input component calls `resize()` inside `requestAnimationFrame`
   * whenever `displayedOverlay` changes. If the user switches to Preview
   * (`display: none`) before that frame runs (e.g. while `plugin-code` loads a
   * nested language grammar), `scrollHeight` and `clientHeight` both read as
   * `0`, leaving `<textarea>` stuck at `height: 0px; min-height: 0px` when
   * switching back to Write so only the uneditable `.carta-highlight` is visible.
   */
  const syncHiddenInputResize: Attachment<HTMLDivElement> = (node) => {
    let rafId = 0
    let isSyncing = false
    let wasHidden = false
    let observedInput: HTMLElement | null = null
    let observedWrapper: HTMLElement | null = null
    let observedHighlight: HTMLElement | null = null

    const resizeTextarea = (inputPane: HTMLElement) => {
      if (isSyncing || getComputedStyle(inputPane).display === "none") return
      const textarea = inputPane.querySelector<HTMLTextAreaElement>("textarea")
      const wrapper = inputPane.querySelector<HTMLElement>(".carta-input-wrapper")
      if (!textarea || !wrapper) return

      isSyncing = true
      try {
        const prevScrollTop = inputPane.scrollTop
        textarea.style.height = "0"
        textarea.style.minHeight = "0"
        const nextHeight = `${textarea.scrollHeight}px`
        const nextMinHeight = `${wrapper.clientHeight}px`
        textarea.style.height = nextHeight
        textarea.style.minHeight = nextMinHeight
        textarea.scrollTop = 0
        if (inputPane.scrollTop !== prevScrollTop) {
          inputPane.scrollTop = prevScrollTop
        }
      } finally {
        isSyncing = false
      }
    }

    const scheduleResize = (inputPane: HTMLElement) => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        rafId = 0
        resizeTextarea(inputPane)
      })
    }

    const resizeObserver = new ResizeObserver(() => {
      if (isSyncing || !observedInput) return
      if (getComputedStyle(observedInput).display === "none") return
      const textarea = observedInput.querySelector<HTMLTextAreaElement>("textarea")
      if (!textarea) return
      const targetHeight = Math.max(
        observedHighlight?.offsetHeight ?? 0,
        observedWrapper?.clientHeight ?? 0,
      )
      if (textarea.offsetHeight === 0 || Math.abs(textarea.offsetHeight - targetHeight) > 4) {
        resizeTextarea(observedInput)
      }
    })

    const bindInputElements = () => {
      const nextInput = node.querySelector<HTMLElement>(".carta-input")
      if (nextInput === observedInput) return

      resizeObserver.disconnect()
      observedInput = nextInput
      observedWrapper = nextInput?.querySelector<HTMLElement>(".carta-input-wrapper") ?? null
      observedHighlight = nextInput?.querySelector<HTMLElement>(".carta-highlight") ?? null

      if (observedInput) {
        wasHidden = getComputedStyle(observedInput).display === "none"
        resizeObserver.observe(observedInput)
        if (observedWrapper) resizeObserver.observe(observedWrapper)
        if (observedHighlight) resizeObserver.observe(observedHighlight)
        if (!wasHidden) resizeTextarea(observedInput)
      }
    }

    const mutationObserver = new MutationObserver(() => {
      bindInputElements()
      if (!observedInput) return
      const isHidden = getComputedStyle(observedInput).display === "none"
      if (wasHidden && !isHidden) {
        resizeTextarea(observedInput)
        scheduleResize(observedInput)
      }
      wasHidden = isHidden
    })

    const onPointerDown = (event: PointerEvent) => {
      if (!observedInput || !observedInput.contains(event.target as Node)) return
      if (getComputedStyle(observedInput).display === "none") return
      const textarea = observedInput.querySelector<HTMLTextAreaElement>("textarea")
      const highlightHeight = observedHighlight?.offsetHeight ?? 0
      if (
        textarea &&
        (textarea.offsetHeight === 0 || textarea.offsetHeight < highlightHeight - 4)
      ) {
        resizeTextarea(observedInput)
      }
    }

    bindInputElements()
    mutationObserver.observe(node, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    })
    node.addEventListener("pointerdown", onPointerDown, true)

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      mutationObserver.disconnect()
      resizeObserver.disconnect()
      node.removeEventListener("pointerdown", onPointerDown, true)
    }
  }

  let hideLinkActionTimer: ReturnType<typeof setTimeout> | null = null
  let switchLinkActionTimer: ReturnType<typeof setTimeout> | null = null
  let pendingSwitchKey: string | null = null
  let isPointerInsideLinkAction = false

  function linkActionKey(link: EditorLinkMatch): string {
    return `${link.start}:${link.end}:${link.url}`
  }

  function clearHideLinkActionTimer() {
    if (hideLinkActionTimer) {
      clearTimeout(hideLinkActionTimer)
      hideLinkActionTimer = null
    }
  }

  function clearSwitchLinkActionTimer() {
    if (switchLinkActionTimer) {
      clearTimeout(switchLinkActionTimer)
      switchLinkActionTimer = null
    }
    pendingSwitchKey = null
  }

  function scheduleHideLinkAction(expectedTrigger?: "hover" | "caret") {
    clearHideLinkActionTimer()
    hideLinkActionTimer = setTimeout(() => {
      hideLinkActionTimer = null
      if (isPointerInsideLinkAction || isFetchingLinkDetails) return
      if (expectedTrigger && editorLinkAction?.trigger !== expectedTrigger) return
      clearSwitchLinkActionTimer()
      editorLinkAction = null
    }, 180)
  }

  function measureLinkRectsInHighlight(
    highlightEl: HTMLElement,
    text: string,
    start: number,
    end: number,
  ): DOMRect[] | null {
    const range = findTextRangeInElement(highlightEl, text, start, end)
    if (!range) return null
    try {
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
      return rects.length > 0 ? rects : null
    } catch {
      return null
    }
  }

  function isRectVisibleInPane(rect: DOMRect, paneRect: DOMRect): boolean {
    return (
      rect.bottom >= paneRect.top &&
      rect.top <= paneRect.bottom &&
      rect.right >= paneRect.left &&
      rect.left <= paneRect.right
    )
  }

  const attachWriteLinkActions: Attachment<HTMLDivElement> = (node) => {
    if (!enableLinkDetails) return
    let observedTextarea: HTMLTextAreaElement | null = null
    let observedInputPane: HTMLElement | null = null
    let observedHighlight: HTMLElement | null = null
    let hoverRafId = 0
    let lastClientX = 0
    let lastClientY = 0

    const isHoverCapable = () =>
      typeof window !== "undefined" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches

    const resolveFallbackCaretRect = (textarea: HTMLTextAreaElement, offset: number): DOMRect | null => {
      if (!carta?.input) return null
      try {
        const coords = carta.input.getCursorXY(offset)
        const taRect = textarea.getBoundingClientRect()
        const rowH = carta.input.getRowHeight() || 22
        const left = taRect.left + coords.x - textarea.offsetLeft
        const top = taRect.top + coords.y - textarea.offsetTop
        return new DOMRect(left, top, 80, rowH)
      } catch {
        return null
      }
    }

    const updateCaretLinkAction = () => {
      if (!enableLinkDetails || !observedTextarea || !observedInputPane) return
      if (getComputedStyle(observedInputPane).display === "none") return
      if (isFetchingLinkDetails) return
      if (document.activeElement !== observedTextarea) return

      const selStart = observedTextarea.selectionStart
      const selEnd = observedTextarea.selectionEnd
      if (selStart !== selEnd) {
        if (editorLinkAction?.trigger === "caret") {
          editorLinkAction = null
        }
        return
      }

      const normalizedVal = value.replace(/\r\n/g, "\n")
      const links = editorLinks
      const matched = links.find((l) => selStart >= l.start && selStart <= l.end)
      if (!matched) {
        if (editorLinkAction?.trigger === "caret") {
          editorLinkAction = null
        }
        return
      }

      const paneRect = observedInputPane.getBoundingClientRect()
      const rects = observedHighlight
        ? measureLinkRectsInHighlight(observedHighlight, normalizedVal, matched.start, matched.end)
        : null
      const rect = rects?.[0] ?? resolveFallbackCaretRect(observedTextarea, matched.start)
      if (!rect || !isRectVisibleInPane(rect, paneRect)) {
        if (editorLinkAction?.trigger === "caret") {
          editorLinkAction = null
        }
        return
      }

      clearHideLinkActionTimer()
      clearSwitchLinkActionTimer()
      editorLinkAction = {
        link: matched,
        rect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
        },
        paneRight: paneRect.right,
        isEndOfLine: normalizedVal.slice(matched.end, matched.lineEnd).trim().length === 0,
        hasExisting: hasLinkDetailsForLink(normalizedVal, matched),
        trigger: "caret",
      }
    }

    const isInsideButtonCorridor = (x: number, y: number): boolean => {
      if (!editorLinkAction || !linkActionPopoverEl) return false
      const btnRect = linkActionPopoverEl.getBoundingClientRect()
      if (btnRect.width === 0 && btnRect.height === 0) return false
      const activeRect: LinkMenuRect = editorLinkAction.rect
      const minX = Math.min(activeRect.left, btnRect.left) - 6
      const maxX = Math.max(activeRect.right, btnRect.right) + 6
      const minY = Math.min(activeRect.top, btnRect.top) - 4
      const maxY = Math.max(activeRect.bottom, btnRect.bottom) + 4
      return x >= minX && x <= maxX && y >= minY && y <= maxY
    }

    const checkHoverAtPoint = () => {
      hoverRafId = 0
      if (!enableLinkDetails || !observedTextarea || !observedInputPane || !observedHighlight) return
      if (!isHoverCapable() || isFetchingLinkDetails || isPointerInsideLinkAction) return
      if (getComputedStyle(observedInputPane).display === "none") return

      const normalizedVal = value.replace(/\r\n/g, "\n")
      const paneRect = observedInputPane.getBoundingClientRect()
      if (
        lastClientX < paneRect.left ||
        lastClientX > paneRect.right ||
        lastClientY < paneRect.top ||
        lastClientY > paneRect.bottom
      ) {
        clearSwitchLinkActionTimer()
        if (editorLinkAction?.trigger === "hover") {
          scheduleHideLinkAction("hover")
        }
        return
      }

      for (const link of editorLinks) {
        const rects = measureLinkRectsInHighlight(
          observedHighlight,
          normalizedVal,
          link.start,
          link.end,
        )
        if (!rects) continue
        const hit = rects.find(
          (r) =>
            isRectVisibleInPane(r, paneRect) &&
            lastClientX >= r.left - 4 &&
            lastClientX <= r.right + 4 &&
            lastClientY >= r.top - 3 &&
            lastClientY <= r.bottom + 3,
        )
        if (hit) {
          const nextState: EditorLinkActionState = {
            link,
            rect: {
              top: hit.top,
              bottom: hit.bottom,
              left: hit.left,
              right: hit.right,
            },
            paneRight: paneRect.right,
            isEndOfLine: normalizedVal.slice(link.end, link.lineEnd).trim().length === 0,
            hasExisting: hasLinkDetailsForLink(normalizedVal, link),
            trigger: "hover",
          }

          const nextKey = linkActionKey(link)
          const currentKey = editorLinkAction ? linkActionKey(editorLinkAction.link) : null

          if (!editorLinkAction || currentKey === nextKey) {
            clearHideLinkActionTimer()
            clearSwitchLinkActionTimer()
            editorLinkAction = nextState
            return
          }

          // When another link's pill is already visible, wait briefly before switching
          // so moving the pointer across an adjacent link line into the pill doesn't jump away.
          if (pendingSwitchKey === nextKey) return
          clearSwitchLinkActionTimer()
          pendingSwitchKey = nextKey
          switchLinkActionTimer = setTimeout(() => {
            switchLinkActionTimer = null
            pendingSwitchKey = null
            if (isPointerInsideLinkAction || isFetchingLinkDetails) return
            clearHideLinkActionTimer()
            editorLinkAction = nextState
          }, isInsideButtonCorridor(lastClientX, lastClientY) ? 240 : 160)
          return
        }
      }

      clearSwitchLinkActionTimer()
      if (editorLinkAction?.trigger === "hover" && !isPointerInsideLinkAction) {
        scheduleHideLinkAction("hover")
      }
    }

    const onTextareaMouseMove = (e: MouseEvent) => {
      if (!enableLinkDetails || !isHoverCapable()) return
      lastClientX = e.clientX
      lastClientY = e.clientY
      if (!hoverRafId) {
        hoverRafId = requestAnimationFrame(checkHoverAtPoint)
      }
    }

    const onTextareaMouseLeave = () => {
      if (hoverRafId) {
        cancelAnimationFrame(hoverRafId)
        hoverRafId = 0
      }
      if (editorLinkAction?.trigger === "hover") {
        scheduleHideLinkAction("hover")
      }
    }

    const onTextareaCaretCheck = () => {
      requestAnimationFrame(updateCaretLinkAction)
    }

    const onTextareaKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && editorLinkAction) {
        clearHideLinkActionTimer()
        clearSwitchLinkActionTimer()
        editorLinkAction = null
        return
      }
      onTextareaCaretCheck()
    }

    const onTextareaBlur = () => {
      if (editorLinkAction?.trigger === "caret") {
        scheduleHideLinkAction("caret")
      }
    }

    const onPaneScroll = () => {
      if (editorLinkAction) {
        clearHideLinkActionTimer()
        clearSwitchLinkActionTimer()
        editorLinkAction = null
      }
    }

    const unbindTextarea = () => {
      if (observedTextarea) {
        observedTextarea.removeEventListener("mousemove", onTextareaMouseMove)
        observedTextarea.removeEventListener("mouseleave", onTextareaMouseLeave)
        observedTextarea.removeEventListener("pointerup", onTextareaCaretCheck)
        observedTextarea.removeEventListener("click", onTextareaCaretCheck)
        observedTextarea.removeEventListener("keyup", onTextareaKeyDown)
        observedTextarea.removeEventListener("keydown", onTextareaKeyDown)
        observedTextarea.removeEventListener("blur", onTextareaBlur)
      }
      if (observedInputPane) {
        observedInputPane.removeEventListener("scroll", onPaneScroll)
      }
      observedTextarea = null
      observedInputPane = null
      observedHighlight = null
    }

    const bindTextarea = () => {
      const nextPane = node.querySelector<HTMLElement>(".carta-input")
      const nextTextarea = nextPane?.querySelector<HTMLTextAreaElement>("textarea") ?? null
      const nextHighlight = nextPane?.querySelector<HTMLElement>(".carta-highlight") ?? null
      if (
        nextPane === observedInputPane &&
        nextTextarea === observedTextarea &&
        nextHighlight === observedHighlight
      ) {
        return
      }

      unbindTextarea()
      observedInputPane = nextPane
      observedTextarea = nextTextarea
      observedHighlight = nextHighlight

      if (observedTextarea && observedInputPane) {
        observedTextarea.addEventListener("mousemove", onTextareaMouseMove)
        observedTextarea.addEventListener("mouseleave", onTextareaMouseLeave)
        observedTextarea.addEventListener("pointerup", onTextareaCaretCheck)
        observedTextarea.addEventListener("click", onTextareaCaretCheck)
        observedTextarea.addEventListener("keyup", onTextareaKeyDown)
        observedTextarea.addEventListener("keydown", onTextareaKeyDown)
        observedTextarea.addEventListener("blur", onTextareaBlur)
        observedInputPane.addEventListener("scroll", onPaneScroll, { passive: true })
      }
    }

    const mutationObserver = new MutationObserver((records) => {
      const hasRelevantMutation = records.some(
        (r) => !(r.target instanceof Element && r.target.closest(".markdown-editor__link-highlight-layer")),
      )
      if (!hasRelevantMutation) return
      bindTextarea()
      if (editorLinkAction) {
        syncHoveredLinkHighlight()
      }
    })

    bindTextarea()
    mutationObserver.observe(node, { childList: true, subtree: true })

    return () => {
      if (hoverRafId) cancelAnimationFrame(hoverRafId)
      clearHideLinkActionTimer()
      clearSwitchLinkActionTimer()
      mutationObserver.disconnect()
      unbindTextarea()
    }
  }

  // ── Image size menu (write tab) ────────────────────────────────────────────
  interface ImageMenuState {
    image: EditorImageMatch
    left: number
    top: number
    rect: { top: number; bottom: number; left: number; right: number }
  }

  let imageMenu = $state<ImageMenuState | null>(null)
  let imageMenuEl = $state<HTMLDivElement | null>(null)
  let imageFreeWidth = $state("")
  let isPointerInsideImageMenu = false
  let hideImageMenuTimer: ReturnType<typeof setTimeout> | null = null
  let switchImageMenuTimer: ReturnType<typeof setTimeout> | null = null
  let pendingImageSwitchStart: number | null = null

  const editorImages = $derived(findMarkdownImagesInText(value.replace(/\r\n/g, "\n")))
  const imageMenuIsFree = $derived(
    imageMenu !== null && imageMenu.image.size !== null && !(imageMenu.image.size in IMAGE_SIZE_PRESETS),
  )

  $effect(() => {
    const el = imageMenuEl
    if (!el || typeof el.showPopover !== "function") return
    try {
      if (imageMenu) {
        if (!el.matches(":popover-open")) el.showPopover()
      } else if (el.matches(":popover-open")) {
        el.hidePopover()
      }
    } catch {}
  })

  function clearHideImageMenuTimer() {
    if (hideImageMenuTimer) clearTimeout(hideImageMenuTimer)
    hideImageMenuTimer = null
  }

  function clearSwitchImageMenuTimer() {
    if (switchImageMenuTimer) clearTimeout(switchImageMenuTimer)
    switchImageMenuTimer = null
    pendingImageSwitchStart = null
  }

  function scheduleHideImageMenu() {
    clearHideImageMenuTimer()
    hideImageMenuTimer = setTimeout(() => {
      hideImageMenuTimer = null
      if (isPointerInsideImageMenu || imageMenuEl?.contains(document.activeElement)) return
      imageMenu = null
    }, 220)
  }

  function applyImageSize(size: ImageSize | null) {
    const current = imageMenu
    if (!current) return
    const normalized = value.replace(/\r\n/g, "\n")
    // Re-locate the image in case the text shifted since the menu opened.
    const target =
      editorImages.find((img) => img.start === current.image.start) ??
      findMarkdownImagesInText(normalized).find((img) => img.start === current.image.start)
    if (!target) {
      imageMenu = null
      return
    }
    value = setImageSizeInText(normalized, target, size)
    const nextImage = { ...target, size }
    imageMenu = { ...current, image: nextImage }
  }

  function applyFreeImageWidth() {
    const n = Number.parseInt(imageFreeWidth, 10)
    if (!Number.isFinite(n)) return
    applyImageSize(String(clampFreeWidth(n)) as ImageSize)
  }

  const attachImageSizeMenu: Attachment<HTMLDivElement> = (node) => {
    if (!f.imageSize) return
    let textarea: HTMLTextAreaElement | null = null
    let pane: HTMLElement | null = null
    let highlight: HTMLElement | null = null
    let rafId = 0
    let x = 0
    let y = 0

    const isInsideImageMenuCorridor = (px: number, py: number): boolean => {
      if (!imageMenu || !imageMenuEl) return false
      const menuRect = imageMenuEl.getBoundingClientRect()
      if (menuRect.width === 0 && menuRect.height === 0) return false
      const activeRect = imageMenu.rect
      const minX = Math.min(activeRect.left, menuRect.left) - 6
      const maxX = Math.max(activeRect.right, menuRect.right) + 6
      const minY = Math.min(activeRect.top, menuRect.top) - 4
      const maxY = Math.max(activeRect.bottom, menuRect.bottom) + 4
      return px >= minX && px <= maxX && py >= minY && py <= maxY
    }

    const check = () => {
      rafId = 0
      if (!textarea || !pane || !highlight || isPointerInsideImageMenu) return
      if (getComputedStyle(pane).display === "none") return
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return
      const text = value.replace(/\r\n/g, "\n")
      const paneRect = pane.getBoundingClientRect()
      for (const image of editorImages) {
        const range = findTextRangeInElement(highlight, text, image.start, image.end)
        if (!range) continue
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
        const hit = rects.find(
          (r) =>
            isRectVisibleInPane(r, paneRect) &&
            x >= r.left - 4 &&
            x <= r.right + 4 &&
            y >= r.top - 3 &&
            y <= r.bottom + 3,
        )
        if (!hit) continue
        const hitRect = { top: hit.top, bottom: hit.bottom, left: hit.left, right: hit.right }
        if (!imageMenu || imageMenu.image.start === image.start) {
          clearHideImageMenuTimer()
          clearSwitchImageMenuTimer()
          if (imageMenu?.image.start === image.start) {
            imageMenu = { ...imageMenu, image, rect: hitRect }
            return
          }
          const menuH = 40
          const top = hit.top - menuH - 4 >= 8 ? hit.top - menuH - 4 : hit.bottom + 4
          const left = Math.max(8, Math.min(hit.left, window.innerWidth - 380))
          imageFreeWidth = image.size && !(image.size in IMAGE_SIZE_PRESETS) ? image.size : ""
          imageMenu = { image, left, top, rect: hitRect }
          return
        }

        // Wait briefly before switching when another image's menu is already open
        // so moving the pointer across an adjacent image line into the menu doesn't jump away.
        if (pendingImageSwitchStart === image.start) return
        clearSwitchImageMenuTimer()
        pendingImageSwitchStart = image.start
        switchImageMenuTimer = setTimeout(() => {
          switchImageMenuTimer = null
          pendingImageSwitchStart = null
          if (isPointerInsideImageMenu) return
          clearHideImageMenuTimer()
          const menuH = 40
          const top = hit.top - menuH - 4 >= 8 ? hit.top - menuH - 4 : hit.bottom + 4
          const left = Math.max(8, Math.min(hit.left, window.innerWidth - 380))
          imageFreeWidth = image.size && !(image.size in IMAGE_SIZE_PRESETS) ? image.size : ""
          imageMenu = { image, left, top, rect: hitRect }
        }, isInsideImageMenuCorridor(x, y) ? 240 : 160)
        return
      }
      clearSwitchImageMenuTimer()
      if (imageMenu) scheduleHideImageMenu()
    }

    // Tap / caret: open the menu when the caret lands inside an image (works on touch).
    const checkCaret = () => {
      rafId = 0
      if (!textarea || !pane || !highlight) return
      if (getComputedStyle(pane).display === "none") return
      if (document.activeElement !== textarea) return
      if (textarea.selectionStart !== textarea.selectionEnd) return
      const caret = textarea.selectionStart
      const image = editorImages.find((img) => caret >= img.start && caret <= img.end)
      if (!image) {
        clearSwitchImageMenuTimer()
        if (imageMenu && !imageMenuEl?.contains(document.activeElement)) imageMenu = null
        return
      }
      const text = value.replace(/\r\n/g, "\n")
      const range = findTextRangeInElement(highlight, text, image.start, image.end)
      const rect = range?.getClientRects()[0]
      if (!rect) return
      const hitRect = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
      clearHideImageMenuTimer()
      clearSwitchImageMenuTimer()
      if (imageMenu?.image.start === image.start) {
        imageMenu = { ...imageMenu, image, rect: hitRect }
        return
      }
      const menuH = 44
      const top = rect.top - menuH - 4 >= 8 ? rect.top - menuH - 4 : rect.bottom + 4
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 300))
      imageFreeWidth = image.size && !(image.size in IMAGE_SIZE_PRESETS) ? image.size : ""
      imageMenu = { image, left, top, rect: hitRect }
    }
    const onCaret = () => {
      requestAnimationFrame(checkCaret)
    }
    const onBlur = () => {
      if (imageMenu) scheduleHideImageMenu()
    }

    const onMove = (e: MouseEvent) => {
      x = e.clientX
      y = e.clientY
      if (!rafId) rafId = requestAnimationFrame(check)
    }
    const onLeave = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = 0
      clearSwitchImageMenuTimer()
      if (imageMenu) scheduleHideImageMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && imageMenu) {
        clearSwitchImageMenuTimer()
        imageMenu = null
      }
    }
    const onScroll = () => {
      clearSwitchImageMenuTimer()
      if (imageMenu) imageMenu = null
    }

    const unbind = () => {
      textarea?.removeEventListener("mousemove", onMove)
      textarea?.removeEventListener("mouseleave", onLeave)
      textarea?.removeEventListener("keydown", onKey)
      textarea?.removeEventListener("pointerup", onCaret)
      textarea?.removeEventListener("keyup", onCaret)
      textarea?.removeEventListener("blur", onBlur)
      pane?.removeEventListener("scroll", onScroll)
      textarea = pane = highlight = null
    }

    const bind = () => {
      const nextPane = node.querySelector<HTMLElement>(".carta-input")
      const nextTextarea = nextPane?.querySelector<HTMLTextAreaElement>("textarea") ?? null
      const nextHighlight = nextPane?.querySelector<HTMLElement>(".carta-highlight") ?? null
      if (nextPane === pane && nextTextarea === textarea && nextHighlight === highlight) return
      unbind()
      pane = nextPane
      textarea = nextTextarea
      highlight = nextHighlight
      textarea?.addEventListener("mousemove", onMove)
      textarea?.addEventListener("mouseleave", onLeave)
      textarea?.addEventListener("keydown", onKey)
      textarea?.addEventListener("pointerup", onCaret)
      textarea?.addEventListener("keyup", onCaret)
      textarea?.addEventListener("blur", onBlur)
      pane?.addEventListener("scroll", onScroll, { passive: true })
    }

    const observer = new MutationObserver(bind)
    bind()
    observer.observe(node, { childList: true, subtree: true })

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      clearHideImageMenuTimer()
      clearSwitchImageMenuTimer()
      observer.disconnect()
      unbind()
    }
  }

  async function handleGetLinkDetails() {
    const currentAction = editorLinkAction
    if (!currentAction || isFetchingLinkDetails) return
    const targetLink = currentAction.link
    const wasExisting = currentAction.hasExisting

    isFetchingLinkDetails = true
    clearHideLinkActionTimer()
    clearSwitchLinkActionTimer()

    try {
      const details = await adapter?.unfurl?.(targetLink.url)
      const entry: LinkDetailEntry = {
        url: targetLink.url,
        title: details?.title?.trim() || null,
        description: details?.description?.trim() || null,
        image: details?.image || null,
      }

      if (!entry.title && !entry.description && !entry.image) {
        toast.info("No title, description, or image found for this link.")
        return
      }

      const textarea = rootEl?.querySelector<HTMLTextAreaElement>(".carta-input textarea")
      const inputPane = rootEl?.querySelector<HTMLElement>(".carta-input")
      const prevPaneScrollTop = inputPane?.scrollTop ?? 0
      const prevTextareaScrollTop = textarea?.scrollTop ?? 0

      if (carta?.input && textarea) {
        carta.input.history?.saveState(textarea.value, textarea.selectionStart)
      }

      const nextValue = upsertLinkDetailsBlock(value, targetLink, entry)
      value = nextValue

      if (textarea) {
        textarea.value = nextValue
        const cursorPos = Math.min(targetLink.end, nextValue.length)
        textarea.setSelectionRange(cursorPos, cursorPos)
        textarea.dispatchEvent(new Event("input", { bubbles: true }))
        carta?.input?.update()
        carta?.input?.history?.saveState(nextValue, cursorPos)
        textarea.focus({ preventScroll: true })
        textarea.scrollTop = prevTextareaScrollTop
      }

      if (inputPane) {
        requestAnimationFrame(() => {
          inputPane.scrollTop = prevPaneScrollTop
        })
      }

      isPointerInsideLinkAction = false
      editorLinkAction = null
      toast.success(wasExisting ? "Link details updated!" : "Link details added!")
    } catch {
      toast.error("Could not load link details.")
    } finally {
      isFetchingLinkDetails = false
    }
  }

  function dataUriToFile(dataUri: string, index: number): File | null {
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUri)
    if (!m?.[1] || !m[2]) return null
    try {
      const bin = atob(m[2].replace(/\s+/g, ""))
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const ext = m[1].split("/")[1] === "jpeg" ? "jpg" : m[1].split("/")[1]
      return new File([bytes], `pasted-${index + 1}.${ext}`, { type: m[1].toLowerCase() })
    } catch {
      return null
    }
  }

  /** Upload (data: URIs) or import (http URLs) pasted HTML images, then swap their URLs in. */
  async function storePastedImages(images: Array<{ placeholder: string; src: string }>) {
    pasteUploadController?.abort()
    const controller = new AbortController()
    pasteUploadController = controller
    let done = 0
    let failed = 0
    pasteUploadProgress = { done, total: images.length, percent: 0 }
    try {
      for (const [i, image] of images.entries()) {
        if (controller.signal.aborted) break
        let stored: EditorAsset | null = null
        try {
          const file = image.src.startsWith("data:") ? dataUriToFile(image.src, i) : null
          if (file && adapter && allow("upload")) {
            stored = await adapter.upload(file, { signal: controller.signal })
          } else if (/^https?:\/\//i.test(image.src) && adapter?.importUrl && allow("import")) {
            stored = await adapter.importUrl(image.src, { signal: controller.signal })
          }
        } catch {
          stored = null
        }
        if (stored) {
          recordSessionUpload(stored)
          value = value.split(image.placeholder).join(stored.url)
        } else {
          failed++
          // Keep public originals; drop what can't be stored (data:, blob:).
          value = /^https?:\/\//i.test(image.src)
            ? value.split(image.placeholder).join(image.src)
            : value.replace(new RegExp(`!\\[[^\\]]*\\]\\(${image.placeholder}\\)`, "g"), "")
        }
        done++
        pasteUploadProgress = { done, total: images.length, percent: Math.round((done / images.length) * 100) }
      }
      if (controller.signal.aborted) {
        for (const image of images) {
          value = /^https?:\/\//i.test(image.src)
            ? value.split(image.placeholder).join(image.src)
            : value.replace(new RegExp(`!\\[[^\\]]*\\]\\(${image.placeholder}\\)`, "g"), "")
        }
        toast.info("Pasted image upload cancelled.")
      } else if (failed > 0) {
        toast.warning("Some pasted images kept their original links or were skipped.")
      } else {
        toast.success(images.length === 1 ? "Pasted image uploaded" : `${images.length} pasted images uploaded`)
      }
    } finally {
      if (pasteUploadController === controller) pasteUploadController = null
      pasteUploadProgress = null
    }
  }

  function onPaste(event: ClipboardEvent) {
    const clipboardData = event.clipboardData
    if (disabled || !clipboardData) return
    const target = event.target
    if (!(target instanceof HTMLTextAreaElement) || !target.closest(".carta-input")) return
    const text = clipboardData.getData("text/plain")

    if (f.embeds) {
      const iframeSrc = extractIframeSrc(text)
      if (iframeSrc && resolveEmbed(iframeSrc, embedProviders)) {
        event.preventDefault()
        insertBlock(`@[embed](${iframeSrc})`)
        return
      }
    }

    // Files (screenshots) go to Carta's attachment plugin.
    if (clipboardData.files && clipboardData.files.length > 0) return
    if (!f.richPaste) return

    const html = clipboardData.getData("text/html")
    if (!html) return
    const converted = convertClipboardHtmlToMarkdown(html, text)
    if (!converted.usedHtml || !converted.markdown) return

    event.preventDefault()
    const uploadImages = f.pasteImageUpload && !!adapter
    let markdown = converted.markdown
    const pending: Array<{ placeholder: string; src: string }> = []
    for (const image of converted.images) {
      if (uploadImages && (image.src.startsWith("data:") || /^https?:\/\//i.test(image.src))) {
        const token = `uploading-${Math.random().toString(36).slice(2, 10)}`
        markdown = markdown.split(image.placeholder).join(token)
        pending.push({ placeholder: token, src: image.src })
      } else if (/^https?:\/\//i.test(image.src)) {
        markdown = markdown.split(image.placeholder).join(image.src.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20"))
      } else {
        markdown = markdown.replace(new RegExp(`!\\[[^\\]]*\\]\\(${image.placeholder}\\)`, "g"), "")
      }
    }
    markdown = markdown.replace(/\n{3,}/g, "\n\n").trim()
    if (!markdown) return
    insertBlock(markdown)
    if (pending.length > 0) void storePastedImages(pending)
  }

  /** Insert at the caret; block content starts on its own paragraph. Undoable. */
  function insertBlock(markdown: string) {
    const input = carta?.input
    if (!input) {
      appendMarkdown(markdown)
      return
    }
    const { selectionStart, selectionEnd, value: current } = input.textarea
    const before = current.slice(0, selectionStart)
    const after = current.slice(selectionEnd)
    const isBlock = markdown.includes("\n") || /^(#{1,6} |[-*+] |\d+\. |> |```|@\[)/.test(markdown)
    const lead = isBlock && before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : ""
    const trail = isBlock && after && !after.startsWith("\n") ? "\n\n" : ""
    applyTextareaEdit(input, before + lead + markdown + trail + after, before.length + lead.length + markdown.length)
  }

  function insertEmbedSnippet(input: InputEnhancer, defaultUrl = "https://...") {
    const pos = input.textarea.selectionStart
    const template = `@[embed](${defaultUrl})`
    input.insertAt(pos, template)
    const urlStart = pos + 9
    const urlEnd = urlStart + defaultUrl.length
    input.textarea.setSelectionRange(urlStart, urlEnd)
    input.update()
  }

  function applyTextareaEdit(
    input: InputEnhancer,
    text: string,
    caret: number,
    selectionEnd = caret,
  ) {
    const textarea = input.textarea
    input.history?.saveState(textarea.value, textarea.selectionStart)
    textarea.value = text
    value = text
    textarea.setSelectionRange(caret, selectionEnd)
    input.history?.saveState(text, selectionEnd)
    input.update()
  }

  function insertTableSnippet(input: InputEnhancer, rows = 3, cols = 3) {
    const textarea = input.textarea
    const pos = textarea.selectionStart
    const before = textarea.value.slice(0, pos)
    const after = textarea.value.slice(textarea.selectionEnd)
    const lead = before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n"
    const trail = after.length === 0 || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n"
    const selected = textarea.value.slice(pos, textarea.selectionEnd)
    // Selection → convert it into a table; otherwise (or if nothing convertible) insert an empty one.
    const table = (selected.trim() ? textToTableText(selected) : null) ?? createTableText(rows, cols)
    applyTextareaEdit(
      input,
      before + lead + table.text + trail + after,
      before.length + lead.length + table.caret,
    )
    textarea.focus()
  }

  // ── Table menu (write tab) ───────────────────────────────────────────────
  type TableCursor = { row: number; col: number }
  interface TableMenuAction {
    id: string
    label: string
    title: string
    group: "row" | "column" | "align" | "more"
    compact?: boolean
    run: (model: TableModel, cursor: TableCursor) => TableOpResult
  }

  const TABLE_MENU_ACTIONS: TableMenuAction[] = [
    { id: "row-above", group: "row", label: "↑+", title: "Insert row above", run: (m, c) => insertRow(m, c, "above") },
    { id: "row-below", group: "row", label: "↓+", title: "Insert row below", run: (m, c) => insertRow(m, c, "below") },
    { id: "row-up", group: "row", label: "⇈", title: "Move row up", run: (m, c) => moveRow(m, c, "up") },
    { id: "row-down", group: "row", label: "⇊", title: "Move row down", run: (m, c) => moveRow(m, c, "down") },
    { id: "row-del", group: "row", label: "✕ row", title: "Delete row", run: deleteRow },
    { id: "col-left", group: "column", label: "←+", title: "Insert column left", run: (m, c) => insertColumn(m, c, "left") },
    { id: "col-right", group: "column", label: "→+", title: "Insert column right", run: (m, c) => insertColumn(m, c, "right") },
    { id: "col-mleft", group: "column", label: "⇇", title: "Move column left", run: (m, c) => moveColumn(m, c, "left") },
    { id: "col-mright", group: "column", label: "⇉", title: "Move column right", run: (m, c) => moveColumn(m, c, "right") },
    { id: "col-del", group: "column", label: "✕ col", title: "Delete column", run: deleteColumn },
    { id: "align-left", group: "align", label: "⬅", title: "Align column left", run: (m, c) => setColumnAlign(m, c, "left" as TableAlign) },
    { id: "align-center", group: "align", label: "↔", title: "Align column center", run: (m, c) => setColumnAlign(m, c, "center") },
    { id: "align-right", group: "align", label: "➡", title: "Align column right", run: (m, c) => setColumnAlign(m, c, "right") },
    { id: "sort-asc", group: "more", label: "A→Z", title: "Sort rows by column (ascending)", run: (m, c) => sortByColumn(m, c, "asc") },
    { id: "sort-desc", group: "more", label: "Z→A", title: "Sort rows by column (descending)", run: (m, c) => sortByColumn(m, c, "desc") },
    { id: "fix", group: "more", label: "Fix", title: "Fix & format table", run: fixTable },
    { id: "compact", group: "more", label: "Compact", title: "Compact table", compact: true, run: fixTable },
  ]
  const TABLE_MENU_GROUPS = ["row", "column", "align", "more"] as const

  let tableMenu = $state<{ left: number; top: number } | null>(null)
  let tableMenuEl = $state<HTMLDivElement | null>(null)
  let isPointerInsideTableMenu = false
  let refreshTableMenu: (() => void) | null = null

  $effect(() => {
    const el = tableMenuEl
    if (!el || typeof el.showPopover !== "function") return
    try {
      if (tableMenu) {
        if (!el.matches(":popover-open")) el.showPopover()
      } else if (el.matches(":popover-open")) {
        el.hidePopover()
      }
    } catch {}
  })

  function runTableAction(action: TableMenuAction) {
    const input = carta?.input
    if (!input) return
    const textarea = input.textarea
    const match = findTableAt(textarea.value, textarea.selectionStart)
    if (!match) {
      tableMenu = null
      return
    }
    const res = action.run(match.model, match.cursor)
    const out = commitTable(textarea.value, match, res.model, res.target, { compact: action.compact })
    applyTextareaEdit(input, out.text, out.caret)
    textarea.focus()
    requestAnimationFrame(() => refreshTableMenu?.())
  }

  function deleteCurrentTable() {
    const input = carta?.input
    if (!input) return
    const textarea = input.textarea
    const match = findTableAt(textarea.value, textarea.selectionStart)
    if (!match) return
    const out = removeTable(textarea.value, match)
    applyTextareaEdit(input, out.text, out.caret)
    textarea.focus()
    tableMenu = null
  }

  /** Tab / Shift+Tab / Shift+Enter inside a table. Returns true when handled. */
  function handleTableKey(e: KeyboardEvent, textarea: HTMLTextAreaElement): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false
    if (e.key !== "Tab" && e.key !== "Enter") return false
    if (textarea.selectionStart !== textarea.selectionEnd) return false
    const input = carta?.input
    if (!input) return false
    const match = findTableAt(textarea.value, textarea.selectionStart)
    if (!match) return false

    if (e.key === "Enter") {
      if (!e.shiftKey) return false
      const out = insertTableLineBreak(textarea.value, textarea.selectionStart)
      if (!out) return false
      applyTextareaEdit(input, out.text, out.caret)
      return true
    }

    const res = nextCell(match.model, match.cursor, e.shiftKey)
    const out = commitTable(textarea.value, match, res.model, res.target)
    applyTextareaEdit(input, out.text, out.caret)
    return true
  }

  type MentionState = {
    start: number
    query: string
    items: Item[]
    active: number
    left: number
    top: number
  }
  let mentionState = $state.raw<MentionState | null>(null)
  let mentionEl = $state<HTMLDivElement | null>(null)
  let mentionSeq = 0
  const mentionListId = $derived(`${fieldId}-mentions`)

  function closeMentions() {
    mentionSeq++
    mentionState = null
  }

  async function refreshMentions(textarea: HTMLTextAreaElement) {
    const cfg = mentions
    if (!cfg || textarea.selectionStart !== textarea.selectionEnd) return closeMentions()
    const hit = findMentionMatch(textarea.value, textarea.selectionStart, cfg.trigger)
    if (!hit) return closeMentions()
    const seq = ++mentionSeq
    let items: Item[] = []
    try {
      items = await cfg.search(hit.query)
    } catch {}
    if (seq !== mentionSeq) return
    if (items.length === 0) {
      mentionState = null
      return
    }
    const prev = mentionState
    const same = prev && prev.start === hit.start && prev.query === hit.query
    let left = 8
    let top = 8
    try {
      const coords = carta?.input?.getCursorXY(hit.start)
      const box = textarea.getBoundingClientRect()
      const rowH = carta?.input?.getRowHeight() || 22
      if (coords) {
        left = Math.max(8, Math.min(box.left + coords.x - textarea.offsetLeft, window.innerWidth - 248))
        top = box.top + coords.y - textarea.offsetTop + rowH + 4
      }
    } catch {}
    mentionState = {
      ...hit,
      items,
      active: same ? Math.min(prev.active, items.length - 1) : 0,
      left,
      top,
    }
  }

  function pickMention(index: number) {
    const state = mentionState
    const cfg = mentions
    const input = carta?.input
    const item = state?.items[index]
    if (!state || !cfg || !input || item === undefined) return
    const textarea = input.textarea
    const inserted = cfg.insert(item)
    const text = textarea.value.slice(0, state.start) + inserted + textarea.value.slice(textarea.selectionStart)
    closeMentions()
    applyTextareaEdit(input, text, state.start + inserted.length)
    textarea.focus()
  }

  const attachTextareaKeys: Attachment<HTMLDivElement> = (node) => {
    const cfg = mentions
    let textarea: HTMLTextAreaElement | null = null

    const onKeyDown = (e: KeyboardEvent) => {
      const state = mentionState
      if (!state || e.isComposing) return
      const swallow = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        swallow()
        const n = state.items.length
        const step = e.key === "ArrowDown" ? 1 : n - 1
        mentionState = { ...state, active: (state.active + step) % n }
      } else if (e.key === "Enter" || e.key === "Tab") {
        swallow()
        pickMention(state.active)
      } else if (e.key === "Escape") {
        swallow()
        closeMentions()
      }
    }
    const onInput = () => textarea && void refreshMentions(textarea)
    const onMove = (e: KeyboardEvent | PointerEvent) => {
      if (e instanceof KeyboardEvent && !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return
      if (textarea && mentionState) void refreshMentions(textarea)
    }
    const onBlur = () => closeMentions()

    const unbind = () => {
      textarea?.removeEventListener("keydown", onKeyDown, true)
      textarea?.removeEventListener("input", onInput)
      textarea?.removeEventListener("keyup", onMove)
      textarea?.removeEventListener("pointerup", onMove)
      textarea?.removeEventListener("blur", onBlur)
      textarea = null
    }
    const bind = () => {
      const next = node.querySelector<HTMLTextAreaElement>(".carta-input textarea")
      if (next === textarea) return
      unbind()
      textarea = next
      if (!cfg) return
      textarea?.addEventListener("keydown", onKeyDown, true)
      textarea?.addEventListener("input", onInput)
      textarea?.addEventListener("keyup", onMove)
      textarea?.addEventListener("pointerup", onMove)
      textarea?.addEventListener("blur", onBlur)
    }

    const observer = new MutationObserver(bind)
    bind()
    observer.observe(node, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      unbind()
      closeMentions()
    }
  }

  $effect(() => {
    const el = mentionEl
    if (!el || typeof el.showPopover !== "function") return
    const open = mentionState !== null
    try {
      if (open) {
        if (!el.matches(":popover-open")) el.showPopover()
      } else if (el.matches(":popover-open")) {
        el.hidePopover()
      }
    } catch {}
  })

  $effect(() => {
    const active = mentionState ? `${mentionListId}-${mentionState.active}` : null
    void tick().then(() => {
      const textarea = rootEl?.querySelector<HTMLTextAreaElement>(".carta-input textarea")
      if (!textarea) return
      if (active) {
        textarea.setAttribute("aria-activedescendant", active)
        textarea.setAttribute("aria-controls", mentionListId)
        document.getElementById(active)?.scrollIntoView({ block: "nearest" })
      } else {
        textarea.removeAttribute("aria-activedescendant")
        textarea.removeAttribute("aria-controls")
      }
    })
  })

  const attachTableMenu: Attachment<HTMLDivElement> = (node) => {
    if (!f.tables) return
    let textarea: HTMLTextAreaElement | null = null
    let pane: HTMLElement | null = null
    let highlight: HTMLElement | null = null
    let rafId = 0

    const check = () => {
      rafId = 0
      if (!textarea || !pane || !highlight) return
      if (getComputedStyle(pane).display === "none" || document.activeElement !== textarea) {
        if (!tableMenuEl?.contains(document.activeElement) && !isPointerInsideTableMenu) tableMenu = null
        return
      }
      if (textarea.selectionStart !== textarea.selectionEnd) {
        tableMenu = null
        return
      }
      const text = textarea.value
      const caret = textarea.selectionStart
      const match = findTableAt(text, caret)
      if (!match) {
        tableMenu = null
        return
      }
      const lineStart = text.lastIndexOf("\n", caret - 1) + 1
      const lineEndIdx = text.indexOf("\n", caret)
      const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx
      const range = findTextRangeInElement(highlight, text.replace(/\r\n/g, "\n"), lineStart, lineEnd)
      const rect = range?.getClientRects()[0]
      if (!rect || !isRectVisibleInPane(rect, pane.getBoundingClientRect())) {
        tableMenu = null
        return
      }
      const menuH = 46
      const top = rect.top - menuH - 4 >= 8 ? rect.top - menuH - 4 : rect.bottom + 4
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 320))
      tableMenu = { left, top }
    }

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(check)
    }
    refreshTableMenu = schedule

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && tableMenu) {
        tableMenu = null
        return
      }
      if (textarea && handleTableKey(e, textarea)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        schedule()
      }
    }
    const onBlur = () => {
      setTimeout(() => {
        if (isPointerInsideTableMenu || tableMenuEl?.contains(document.activeElement)) return
        if (document.activeElement !== textarea) tableMenu = null
      }, 200)
    }
    const onScroll = () => {
      if (tableMenu) tableMenu = null
    }

    const unbind = () => {
      textarea?.removeEventListener("keydown", onKeyDown, true)
      textarea?.removeEventListener("keyup", schedule)
      textarea?.removeEventListener("pointerup", schedule)
      textarea?.removeEventListener("focus", schedule)
      textarea?.removeEventListener("blur", onBlur)
      pane?.removeEventListener("scroll", onScroll)
      textarea = pane = highlight = null
    }

    const bind = () => {
      const nextPane = node.querySelector<HTMLElement>(".carta-input")
      const nextTextarea = nextPane?.querySelector<HTMLTextAreaElement>("textarea") ?? null
      const nextHighlight = nextPane?.querySelector<HTMLElement>(".carta-highlight") ?? null
      if (nextPane === pane && nextTextarea === textarea && nextHighlight === highlight) return
      unbind()
      pane = nextPane
      textarea = nextTextarea
      highlight = nextHighlight
      textarea?.addEventListener("keydown", onKeyDown, true)
      textarea?.addEventListener("keyup", schedule)
      textarea?.addEventListener("pointerup", schedule)
      textarea?.addEventListener("focus", schedule)
      textarea?.addEventListener("blur", onBlur)
      pane?.addEventListener("scroll", onScroll, { passive: true })
    }

    const observer = new MutationObserver(bind)
    bind()
    observer.observe(node, { childList: true, subtree: true })

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      refreshTableMenu = null
      observer.disconnect()
      unbind()
    }
  }

  function handleSortSelectedRows(input: InputEnhancer) {
    const textarea = input.textarea
    const result = sortSelectedRows(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
    )

    if (!result.changed) {
      if (result.reason === "single-line") {
        toast.info("Select 2 or more rows to sort.")
      } else if (result.reason === "identical") {
        toast.info("Selected rows are identical.")
      }
      return
    }

    input.history?.saveState(textarea.value, textarea.selectionStart)
    textarea.value = result.text
    value = result.text
    textarea.setSelectionRange(result.selectionStart, result.selectionEnd)
    input.history?.saveState(result.text, result.selectionStart)
    input.update()
    toast.success(`Sorted ${result.rowCount} rows (${result.direction === "asc" ? "ASC" : "DESC"})`)
  }

  /** Safe fallback when the app passes neither `render` nor `sanitize`: show text only. */
  function escapeHtml(html: string): string {
    return html.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  }

  function createCartaInstance() {
    const embedPlugin: Plugin = {
      icons: [
        {
          id: "embed",
          label: "Embed URL",
          component: EmbedIcon,
          action: (input) => {
            insertEmbedSnippet(input, "https://...")
          },
        },
      ],
    }

    const tablePlugin: Plugin = {
      icons: [
        {
          id: "table",
          label: "Insert table",
          component: TableIcon,
          action: (input) => {
            insertTableSnippet(input)
          },
        },
      ],
    }

    const sortRowsPlugin: Plugin = {
      icons: [
        {
          id: "sortRows",
          label: "Sort selected rows (ASC / DESC)",
          component: SortRowsIcon,
          action: (input) => {
            handleSortSelectedRows(input)
          },
        },
      ],
    }

    const extensions: Plugin[] = []
    if (enableAttachment) {
      extensions.push(
        attachment({
          supportedMimeTypes: [...accept],
          upload: async (file) => {
            const res = await uploadAsset(file)
            if (!res.url || !res.asset) {
              if (res.error) toast.error(res.error)
              return null
            }
            recordSessionUpload(res.asset)
            return res.url
          },
        }),
      )
    }
    const snippets: SlashSnippet[] = [
      {
        id: "heading",
        group: "Format",
        title: "Heading",
        description: "Section heading",
        action: (input) => {
          input.insertAt(input.textarea.selectionStart, "## ")
          input.update()
        },
      },
      {
        id: "list",
        group: "Format",
        title: "Bullet list",
        description: "Unordered list",
        action: (input) => {
          input.insertAt(input.textarea.selectionStart, "- \n- \n")
          input.update()
        },
      },
    ]
    if (f.tables) {
      snippets.push({
        id: "table",
        group: "Insert",
        title: "Table",
        description: "Insert a 3×3 table: /table",
        action: (input) => insertTableSnippet(input),
      })
    }
    if (f.embeds) {
      snippets.push({
        id: "embed",
        group: "Insert",
        title: "Embed video",
        description: "Embed an allowed video (e.g. YouTube): /embed",
        action: (input) => insertEmbedSnippet(input, "https://www.youtube.com/watch?v=..."),
      })
    }
    extensions.push(slash({ snippets }))
    if (f.embeds) extensions.push(embedPlugin)
    if (f.tables) extensions.push(tablePlugin, sortRowsPlugin)
    extensions.push(code())

    // Carta also runs `sanitizer` on its syntax-highlight overlay, so it must not escape.
    // Preview HTML is sanitized below (or comes from the app's `render`).
    const instance = new Carta({
      sanitizer: (html) => html,
      disableTabCapture: !tabIndents,
      extensions,
    })

    const TABLE_CELL_PREFIX_BY_ID: Record<string, CellPrefixKind> = {
      bulletedList: "bullet",
      numberedList: "number",
      taskList: "task",
      heading: "heading",
      quote: "quote",
    }
    const wrapTablePrefixAction = (
      id: string,
      original: (input: InputEnhancer) => void,
    ): ((input: InputEnhancer) => void) => {
      const kind = f.tables ? TABLE_CELL_PREFIX_BY_ID[id] : undefined
      if (!kind && id !== "numberedList") return original
      return (input) => {
        const textarea = input.textarea
        const out = kind && toggleTableCellPrefix(
          textarea.value,
          textarea.selectionStart,
          textarea.selectionEnd,
          kind,
        )
        if (out) {
          applyTextareaEdit(input, out.text, out.selectionStart, out.selectionEnd)
          requestAnimationFrame(() => refreshTableMenu?.())
          return
        }
        if (id === "numberedList") {
          const listOut = toggleNumberedListLines(
            textarea.value,
            textarea.selectionStart,
            textarea.selectionEnd,
          )
          applyTextareaEdit(input, listOut.text, listOut.selectionStart, listOut.selectionEnd)
          return
        }
        original(input)
      }
    }
    for (const icon of instance.icons ?? []) {
      ;(icon as MutableAction).action = wrapTablePrefixAction(icon.id, icon.action)
    }
    for (const shortcut of instance.keyboardShortcuts ?? []) {
      ;(shortcut as MutableAction).action = wrapTablePrefixAction(shortcut.id, shortcut.action)
    }

    const rawRender = instance.render.bind(instance)
    const rawRenderSSR = instance.renderSSR.bind(instance)
    const pipeline = { features: f, embedProviders }
    const textOnly = (markdown: string) => `<pre class="markdown-editor__text-preview">${escapeHtml(markdown)}</pre>`
    instance.render = async (markdown: string) => {
      if (render) return render(markdown)
      if (!sanitize) return textOnly(markdown)
      const prepared = prepareMarkdown(markdown, pipeline)
      return sanitize(finishHtml(await rawRender(prepared.markdown), prepared))
    }
    instance.renderSSR = (markdown: string) => {
      if (render) {
        const out = render(markdown)
        return typeof out === "string" ? out : ""
      }
      if (!sanitize) return textOnly(markdown)
      const prepared = prepareMarkdown(markdown, pipeline)
      return sanitize(finishHtml(rawRenderSSR(prepared.markdown), prepared))
    }

    return instance
  }

  let carta = $state.raw<Carta | null>(null)

  type ToolbarIcon = Carta["icons"][number]
  let toolbarEl = $state<HTMLDivElement | null>(null)
  let toolbarLeftEl = $state<HTMLDivElement | null>(null)
  let toolbarRightEl = $state<HTMLDivElement | null>(null)
  let overflowTriggerEl = $state<HTMLButtonElement | null>(null)
  let overflowMenuEl = $state<HTMLDivElement | null>(null)
  let visibleIconCount = $state<number | null>(null)
  let isOverflowMenuOpen = $state(false)
  let overflowMenuPos = $state<{ top: number; right: number } | null>(null)

  const allToolbarIcons = $derived(
    (carta?.icons ?? []).filter((icon) => !toolbar?.hide?.includes(icon.id as ToolbarButtonId)),
  )
  const effectiveVisibleIconCount = $derived(
    visibleIconCount === null
      ? allToolbarIcons.length
      : Math.min(allToolbarIcons.length, Math.max(0, visibleIconCount)),
  )
  const visibleToolbarIcons = $derived(allToolbarIcons.slice(0, effectiveVisibleIconCount))
  const overflowToolbarIcons = $derived(allToolbarIcons.slice(effectiveVisibleIconCount))

  function closeOverflowMenu() {
    const el = overflowMenuEl
    if (!el) return
    try {
      if (el.matches(":popover-open")) el.hidePopover()
    } catch {}
    isOverflowMenuOpen = false
  }

  function updateOverflowMenuPosition() {
    if (!overflowTriggerEl || typeof window === "undefined") return
    if (typeof CSS !== "undefined" && CSS.supports?.("position-area", "block-end")) {
      overflowMenuPos = null
      return
    }
    const triggerRect = overflowTriggerEl.getBoundingClientRect()
    const toolbarBottom = toolbarEl ? toolbarEl.getBoundingClientRect().bottom : triggerRect.bottom
    overflowMenuPos = {
      top: Math.round(toolbarBottom + 4),
      right: Math.max(8, Math.round(window.innerWidth - triggerRect.right)),
    }
  }

  function recomputeVisibleIcons() {
    if (!toolbarEl || !toolbarLeftEl) return
    const toolbarWidth = toolbarEl.clientWidth
    if (toolbarWidth <= 0) return

    const total = allToolbarIcons.length
    if (total === 0) {
      visibleIconCount = 0
      closeOverflowMenu()
      return
    }

    const sampleIcon = toolbarRightEl?.querySelector<HTMLElement>(".carta-icon")
    let iconSlotWidth = 34
    if (sampleIcon) {
      const cs = getComputedStyle(sampleIcon)
      iconSlotWidth = sampleIcon.getBoundingClientRect().width + (parseFloat(cs.marginLeft) || 0)
    } else {
      const rootFs = parseFloat(getComputedStyle(toolbarEl).fontSize) || 16
      iconSlotWidth = rootFs * 2 + 2
    }
    if (iconSlotWidth <= 0) iconSlotWidth = 34

    const rightPad = toolbarRightEl ? parseFloat(getComputedStyle(toolbarRightEl).paddingRight) || 0 : 12
    const leftWidth = toolbarLeftEl.getBoundingClientRect().width
    const available = toolbarWidth - leftWidth - rightPad - 6

    if (available >= total * iconSlotWidth) {
      visibleIconCount = total
      closeOverflowMenu()
    } else {
      const fit = Math.floor((available - iconSlotWidth) / iconSlotWidth)
      visibleIconCount = Math.max(0, Math.min(total - 1, fit))
    }
  }

  const attachToolbarOverflow: Attachment<HTMLDivElement> = () => {
    recomputeVisibleIcons()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      recomputeVisibleIcons()
    })
    if (toolbarEl) observer.observe(toolbarEl)
    if (toolbarLeftEl) observer.observe(toolbarLeftEl)
    return () => observer.disconnect()
  }

  function runToolbarIcon(icon: ToolbarIcon, event: MouseEvent) {
    event.stopPropagation()
    event.preventDefault()
    closeOverflowMenu()
    clearHideLinkActionTimer()
    clearSwitchLinkActionTimer()
    editorLinkAction = null
    if (carta?.input) {
      icon.action(carta.input)
      carta.input.update()
      carta.input.textarea.focus()
    }
  }

  function handleOverflowToggle(event: ToggleEvent) {
    isOverflowMenuOpen = event.newState === "open"
    if (isOverflowMenuOpen) {
      updateOverflowMenuPosition()
    }
  }

  async function handleOverflowTriggerKeydown(event: KeyboardEvent) {
    if (event.key !== "ArrowDown") return
    event.preventDefault()
    const menu = overflowMenuEl
    if (!menu) return
    try {
      if (!menu.matches(":popover-open")) {
        if (overflowTriggerEl) {
          try {
            (menu.showPopover as (options?: { source?: HTMLElement | null }) => void).call(menu, { source: overflowTriggerEl })
          } catch {
            menu.showPopover()
          }
        } else {
          menu.showPopover()
        }
      }
    } catch {}
    await tick()
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }

  // While the overflow menu is open, Escape closes only the menu (not a parent dialog).
  $effect(() => {
    if (!isOverflowMenuOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopImmediatePropagation()
      closeOverflowMenu()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  })

  function handleOverflowMenuKeydown(event: KeyboardEvent) {
    if (event.key === "Tab") {
      closeOverflowMenu()
      return
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
    const menu = overflowMenuEl
    if (!menu) return
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return

    event.preventDefault()
    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement)
    let nextIdx = 0
    if (event.key === "Home") nextIdx = 0
    else if (event.key === "End") nextIdx = items.length - 1
    else if (event.key === "ArrowDown") nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length
    else if (event.key === "ArrowUp")
      nextIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1
    items[nextIdx]?.focus()
  }

  $effect(() => {
    if (!carta) return
    const id = `${fieldId}-input`
    const described = ariaDescribedBy
    void ariaLabel
    void ariaLabelledby
    const invalid = ariaInvalid
    const off = disabled
    void tick().then(() => {
      const textarea = rootEl?.querySelector<HTMLTextAreaElement>(".carta-input textarea")
      if (!textarea) return
      textarea.id = id
      if (ariaLabelledby) textarea.setAttribute("aria-labelledby", ariaLabelledby)
      else if (label) textarea.setAttribute("aria-labelledby", `${fieldId}-label`)
      else textarea.removeAttribute("aria-labelledby")
      if (ariaLabel) textarea.setAttribute("aria-label", ariaLabel)
      else textarea.removeAttribute("aria-label")
      if (described) textarea.setAttribute("aria-describedby", described)
      else textarea.removeAttribute("aria-describedby")
      if (invalid) textarea.setAttribute("aria-invalid", invalid)
      else textarea.removeAttribute("aria-invalid")
      textarea.readOnly = off
    })
  })

  onMount(() => {
    carta = createCartaInstance()
    return () => {
      pasteUploadController?.abort()
    }
  })
</script>

<div
  bind:this={rootEl}
  class={["markdown-editor", className]}
  class:is-disabled={disabled}
  {@attach wheelScrollChain}
  {@attach syncHiddenInputResize}
  {@attach attachWriteLinkActions}
  {@attach attachImageSizeMenu}
  {@attach attachTextareaKeys}
  {@attach attachTableMenu}
  {@attach previewHoverController.attachContainer}
  onpaste={onPaste}
  onfocusout={handleFocusOut}
  style:--editor-min-height={minHeight}
>
  {#if label}
    <label class="markdown-editor__label" id="{fieldId}-label" for="{fieldId}-input">{label}</label>
  {/if}

  {#if name}
    <!-- Native form POST -->
    <input type="hidden" {name} {value} {required} />
  {/if}

  {#if pasteUploadProgress}
    <div class="markdown-editor__upload-progress" role="region" aria-label="Pasted image upload progress">
      <div class="markdown-editor__upload-row">
        <span class="markdown-editor__upload-text">
          Uploading pasted images ({pasteUploadProgress.done}/{pasteUploadProgress.total})
        </span>
        <div class="markdown-editor__upload-meta">
          <span class="markdown-editor__upload-pct">{pasteUploadProgress.percent}%</span>
          <button
            type="button"
            class="markdown-editor__upload-cancel"
            onclick={cancelPasteUpload}
          >
            Cancel
          </button>
        </div>
      </div>
      <div
        class="markdown-editor__upload-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pasteUploadProgress.percent}
      >
        <div
          class="markdown-editor__upload-fill"
          style:width={`${pasteUploadProgress.percent}%`}
        ></div>
      </div>
    </div>
  {/if}

  {#if carta}
      <div class="markdown-editor__shell carta-theme__github" id={fieldId}>
        <div
          bind:this={toolbarEl}
          {@attach attachToolbarOverflow}
          class="carta-toolbar markdown-editor__toolbar"
        >
          <div
            bind:this={toolbarLeftEl}
            class="carta-toolbar-left"
            role="tablist"
            aria-label="Editor views"
          >
            <button
              type="button"
              id={writeTabId}
              role="tab"
              aria-selected={activeTab === "write"}
              tabindex={activeTab === "write" ? 0 : -1}
              class={["markdown-editor__tab", activeTab === "write" && "carta-active"]}
              onclick={() => selectEditorTab("write")}
              onkeydown={(e) => handleTabKeydown(e, "write")}
            >
              {text.write}
            </button>
            <button
              type="button"
              id={previewTabId}
              role="tab"
              aria-selected={activeTab === "preview"}
              tabindex={activeTab === "preview" ? 0 : -1}
              class={["markdown-editor__tab", activeTab === "preview" && "carta-active"]}
              onclick={() => selectEditorTab("preview")}
              onkeydown={(e) => handleTabKeydown(e, "preview")}
            >
              {text.preview}
            </button>
            {#if enableAttachmentsTab}
            <button
              type="button"
              id={attachmentsTabId}
              role="tab"
              aria-selected={activeTab === "attachments"}
              tabindex={activeTab === "attachments" ? 0 : -1}
              class={["markdown-editor__tab", activeTab === "attachments" && "carta-active"]}
              onclick={() => selectEditorTab("attachments")}
              onkeydown={(e) => handleTabKeydown(e, "attachments")}
            >
              <span>{text.attachments}</span>
              {#if attachmentItems.length > 0}
                <span class="markdown-editor__tab-count">{attachmentItems.length}</span>
              {/if}
            </button>
            {/if}
          </div>

          <div class="carta-filler"></div>

          <div
            bind:this={toolbarRightEl}
            class="carta-toolbar-right"
            role="toolbar"
            aria-label={text.toolbar}
          >
            {#if activeTab === "write"}
              {#each visibleToolbarIcons as icon (icon.id)}
                <button
                  type="button"
                  class="carta-icon"
                  title={icon.label}
                  aria-label={icon.label}
                  onmousedown={(e) => e.preventDefault()}
                  onclick={(e) => runToolbarIcon(icon, e)}
                >
                  <icon.component />
                </button>
              {/each}
              {#if overflowToolbarIcons.length > 0}
                <button
                  bind:this={overflowTriggerEl}
                  type="button"
                  class={["carta-icon", "markdown-editor__overflow-btn", isOverflowMenuOpen && "is-open"]}
                  popovertarget={overflowMenuId}
                  aria-haspopup="menu"
                  aria-expanded={isOverflowMenuOpen}
                  aria-label="More formatting options"
                  title="More formatting options"
                  onmousedown={(e) => e.preventDefault()}
                  onkeydown={handleOverflowTriggerKeydown}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M4 8a2 2 0 1 1-3.999.001A2 2 0 0 1 4 8m6 0a2 2 0 1 1-3.999.001A2 2 0 0 1 10 8m6 0a2 2 0 1 1-3.999.001A2 2 0 0 1 16 8"
                    />
                  </svg>
                </button>
                <div
                  bind:this={overflowMenuEl}
                  id={overflowMenuId}
                  popover="auto"
                  role="menu"
                  aria-label="More formatting options"
                  class="markdown-editor__overflow-menu"
                  style:top={overflowMenuPos ? `${overflowMenuPos.top}px` : undefined}
                  style:right={overflowMenuPos ? `${overflowMenuPos.right}px` : undefined}
                  ontoggle={(e) => handleOverflowToggle(e as ToggleEvent)}
                  onkeydown={handleOverflowMenuKeydown}
                >
                  {#each overflowToolbarIcons as icon (icon.id)}
                    <button
                      type="button"
                      role="menuitem"
                      class="markdown-editor__overflow-item"
                      onmousedown={(e) => e.preventDefault()}
                      onclick={(e) => runToolbarIcon(icon, e)}
                    >
                      <span class="markdown-editor__overflow-item-icon" aria-hidden="true">
                        <icon.component />
                      </span>
                      <span class="markdown-editor__overflow-item-label">{icon.label}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            {/if}
          </div>
        </div>

        <div
          class="markdown-editor__carta-pane"
          role="tabpanel"
          aria-labelledby={activeTab === "preview" ? previewTabId : writeTabId}
          hidden={activeTab === "attachments" || undefined}
        >
          <CartaMarkdownEditor
            {carta}
            bind:value
            {placeholder}
            theme="github"
            mode="tabs"
            disableToolbar={true}
            selectedTab={activeTab === "preview" ? "preview" : "write"}
          />
        </div>

        {#if enableAttachmentsTab}
          <div
            class="markdown-editor__attachments-pane"
            role="tabpanel"
            aria-labelledby={attachmentsTabId}
            hidden={activeTab !== "attachments" || undefined}
          >
            <AttachmentsPanel
              items={attachmentItems}
              isResolving={isResolvingAttachments}
              pendingCount={pendingChangesCount}
              busyUrl={busyAttachmentUrl}
              canRename={!!adapter?.rename && allow("rename")}
              canReplace={allow("replace")}
              {accept}
              onRename={handleRenameAttachment}
              onReplace={handleReplaceAttachment}
              onRemove={handleRemoveAttachment}
              onAddFile={enableAttachment ? handleAddAttachmentFile : undefined}
            />
          </div>
        {/if}
      </div>
  {:else}
    <div class="markdown-editor__fallback" aria-busy="true">
      <textarea
        class="markdown-editor__fallback-input"
        {placeholder}
        readonly
        tabindex="-1"
        aria-hidden="true"
        bind:value
        rows={8}
      ></textarea>
    </div>
  {/if}

  <div
    bind:this={mentionEl}
    id={mentionListId}
    popover="manual"
    role="listbox"
    aria-label={text.suggestions}
    class="markdown-editor__image-menu markdown-editor__mention-menu"
    data-open={mentionState ? "true" : "false"}
    style:left={mentionState ? `${mentionState.left}px` : undefined}
    style:top={mentionState ? `${mentionState.top}px` : undefined}
  >
    {#if mentionState && mentions}
      {#each mentionState.items as item, i (i)}
        <div
          id={`${mentionListId}-${i}`}
          role="option"
          aria-selected={i === mentionState.active}
          class="markdown-editor__mention-item"
          data-active={i === mentionState.active}
          onmousedown={(e) => {
            e.preventDefault()
            pickMention(i)
          }}
        >
          {mentions.label(item)}
        </div>
      {/each}
    {/if}
  </div>

  <div
    bind:this={tableMenuEl}
    popover="manual"
    class="markdown-editor__image-menu markdown-editor__table-menu"
    role="toolbar"
    aria-label="Table"
    data-open={tableMenu ? "true" : "false"}
    style:left={tableMenu ? `${tableMenu.left}px` : undefined}
    style:top={tableMenu ? `${tableMenu.top}px` : undefined}
    onpointerenter={() => {
      isPointerInsideTableMenu = true
    }}
    onpointerleave={() => {
      isPointerInsideTableMenu = false
    }}
  >
    {#if tableMenu}
      {#each TABLE_MENU_GROUPS as group (group)}
        <span class="markdown-editor__table-menu-group">
          {#each TABLE_MENU_ACTIONS.filter((a) => a.group === group) as action (action.id)}
            <button
              type="button"
              class="markdown-editor__image-menu-btn"
              title={action.title}
              aria-label={action.title}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => runTableAction(action)}
            >
              {action.label}
            </button>
          {/each}
        </span>
      {/each}
      <button
        type="button"
        class="markdown-editor__image-menu-btn"
        title="Delete table"
        aria-label="Delete table"
        onmousedown={(e) => e.preventDefault()}
        onclick={deleteCurrentTable}
      >
        🗑
      </button>
    {/if}
  </div>

  <div
    bind:this={imageMenuEl}
    popover="manual"
    class="markdown-editor__image-menu"
    role="toolbar"
    aria-label="Image size"
    data-open={imageMenu ? "true" : "false"}
    style:left={imageMenu ? `${imageMenu.left}px` : undefined}
    style:top={imageMenu ? `${imageMenu.top}px` : undefined}
    onpointerenter={() => {
      isPointerInsideImageMenu = true
      clearHideImageMenuTimer()
      clearSwitchImageMenuTimer()
    }}
    onpointerleave={() => {
      isPointerInsideImageMenu = false
      scheduleHideImageMenu()
    }}
  >
    {#if imageMenu}
      {#each IMAGE_SIZE_PRESET_NAMES as preset (preset)}
        <button
          type="button"
          class="markdown-editor__image-menu-btn"
          data-active={imageMenu.image.size === preset}
          title={`${IMAGE_SIZE_PRESETS[preset]}px`}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => applyImageSize(preset)}
        >
          {preset}
        </button>
      {/each}
      <span class="markdown-editor__image-menu-free" data-active={imageMenuIsFree}>
        <input
          type="number"
          min={MIN_FREE_IMAGE_WIDTH}
          max={MAX_FREE_IMAGE_WIDTH}
          placeholder="free"
          aria-label="Free width in pixels"
          bind:value={imageFreeWidth}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              applyFreeImageWidth()
            }
          }}
        />
        <span aria-hidden="true">px</span>
        <button
          type="button"
          class="markdown-editor__image-menu-btn"
          onmousedown={(e) => e.preventDefault()}
          onclick={applyFreeImageWidth}
        >
          set
        </button>
      </span>
      <button
        type="button"
        class="markdown-editor__image-menu-btn"
        data-active={imageMenu.image.size === null}
        title="Default (full width)"
        onmousedown={(e) => e.preventDefault()}
        onclick={() => applyImageSize(null)}
      >
        auto
      </button>
    {/if}
  </div>

  {#if enableLinkDetails}
    <div
      bind:this={linkActionPopoverEl}
      popover="manual"
      class={["markdown-editor__link-action", editorLinkAction && "is-open"]}
      aria-hidden={editorLinkAction ? undefined : "true"}
      style:left={editorLinkActionPos ? `${editorLinkActionPos.left}px` : undefined}
      style:top={editorLinkActionPos && editorLinkActionPos.top !== null
        ? `${editorLinkActionPos.top}px`
        : undefined}
      style:bottom={editorLinkActionPos && editorLinkActionPos.bottom !== null
        ? `${editorLinkActionPos.bottom}px`
        : undefined}
      onpointerenter={() => {
        isPointerInsideLinkAction = true
        clearHideLinkActionTimer()
        clearSwitchLinkActionTimer()
      }}
      onpointerleave={() => {
        isPointerInsideLinkAction = false
        if (editorLinkAction?.trigger === "hover") {
          scheduleHideLinkAction("hover")
        }
      }}
    >
      {#if editorLinkAction}
        <button
          type="button"
          class="markdown-editor__link-action-btn"
          disabled={isFetchingLinkDetails}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => void handleGetLinkDetails()}
        >
          <span class="markdown-editor__link-action-icon" aria-hidden="true">
            {#if isFetchingLinkDetails}
              ⏳
            {:else if editorLinkAction.hasExisting}
              ↻
            {:else}
              🔗
            {/if}
          </span>
          <span>
            {#if isFetchingLinkDetails}
              Fetching link details…
            {:else if editorLinkAction.hasExisting}
              Refresh link details
            {:else}
              Get link details
            {/if}
          </span>
        </button>
      {/if}
    </div>

    <LinkHoverCard
      target={previewHoverTarget}
      onPointerEnter={() => previewHoverController.handleCardEnter()}
      onPointerLeave={() => previewHoverController.handleCardLeave()}
      onDismiss={() => previewHoverController.dismiss()}
    />
  {/if}
</div>

<style>
  .markdown-editor {
    display: flex;
    flex-direction: column;
    gap: var(--md-space-xs, 4px);
  }

  .markdown-editor__label {
    font-size: var(--md-label-size, 0.75rem);
    color: var(--md-muted, #59636e);
    text-transform: uppercase;
    letter-spacing: var(--md-label-spacing, 0.02em);
    font-weight: 500;
  }

  .markdown-editor__upload-progress {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.5rem 0.7rem;
    border-radius: 6px;
    border: 1px solid var(--md-border, #d1d9e0);
    background: color-mix(in srgb, #0284c7 6%, var(--md-surface, #ffffff));
  }

  .markdown-editor__upload-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.65rem;
    font-size: 0.78rem;
  }

  .markdown-editor__upload-text {
    color: var(--md-text, #1f2328);
    font-weight: 600;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .markdown-editor__upload-meta {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    flex-shrink: 0;
  }

  .markdown-editor__upload-pct {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    color: #0284c7;
  }

  .markdown-editor__upload-cancel {
    padding: 0.1rem 0.45rem;
    font-size: 0.72rem;
    font-weight: 600;
    border-radius: 4px;
    border: 1px solid var(--md-border, #d1d9e0);
    background: var(--md-surface, #ffffff);
    color: var(--md-muted, #59636e);
    cursor: pointer;
  }

  .markdown-editor__upload-cancel:hover {
    color: #dc2626;
    border-color: #fca5a5;
  }

  .markdown-editor__upload-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--md-muted, #59636e) 18%, transparent);
    overflow: hidden;
  }

  .markdown-editor__upload-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, #0284c7, #38bdf8);
    transition: width 0.2s ease-out;
  }

  :global([data-theme="dark"]) .markdown-editor__upload-progress {
    background: rgba(2, 132, 199, 0.12);
    border-color: rgba(255, 255, 255, 0.14);
  }

  :global([data-theme="dark"]) .markdown-editor__upload-text {
    color: #e2e8f0;
  }

  :global([data-theme="dark"]) .markdown-editor__upload-pct {
    color: #38bdf8;
  }

  :global([data-theme="dark"]) .markdown-editor__upload-cancel {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.15);
    color: #cbd5e1;
  }

  .markdown-editor__fallback-input {
    width: 100%;
    min-height: var(--editor-min-height, 280px);
    padding: var(--md-space, 12px);
    font: inherit;
    line-height: 1.6;
    color: var(--md-text, #1f2328);
    background: var(--md-surface, #ffffff);
    border: 1px solid var(--md-border, #d1d9e0);
    border-radius: var(--md-radius, 8px);
    resize: vertical;
  }

  .markdown-editor__fallback-input::placeholder {
    color: color-mix(in srgb, var(--md-muted, #59636e) 75%, transparent);
    opacity: 1;
  }

  .markdown-editor__fallback-input:focus,
  .markdown-editor__fallback-input:focus-visible {
    outline: none;
    border-color: var(--md-border, #d1d9e0);
    box-shadow: none;
    --tw-ring-shadow: 0 0 #0000;
    --tw-ring-offset-shadow: 0 0 #0000;
  }

  /*
   * GitHub-example chrome (tabs + toolbar), adapted to site tokens.
   * Structure mirrors docs/src/lib/styles/github.scss from Carta.
   */
  .markdown-editor :global(.carta-theme__github) {
    --carta-bg: var(--md-surface, #ffffff);
    --carta-bg-toolbar: color-mix(in srgb, var(--md-muted, #59636e) 8%, var(--md-surface, #ffffff));
    --carta-border: var(--md-border, #d1d9e0);
    --carta-accent: var(--md-accent, #0969da);
    --carta-text: var(--md-text, #1f2328);
    --carta-muted: var(--md-muted, #59636e);
    --selection-color: color-mix(in srgb, var(--md-accent, #0969da) 28%, transparent);
    --hover-color: color-mix(in srgb, var(--md-muted, #59636e) 12%, transparent);
    --caret-color: var(--carta-text);
    --text-color: var(--carta-text);
  }

  .markdown-editor :global(.carta-theme__github.carta-editor) {
    background: var(--carta-bg);
    color: var(--carta-text);
    border: 1px solid var(--carta-border);
    border-radius: var(--md-radius, 8px);
    min-height: var(--editor-min-height, 280px);
  }

  .markdown-editor__shell {
    background: var(--carta-bg);
    color: var(--carta-text);
    border: 1px solid var(--carta-border);
    border-radius: var(--md-radius, 8px);
    min-height: var(--editor-min-height, 280px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .markdown-editor__shell :global(.carta-theme__github.carta-editor) {
    border: none;
    border-radius: 0;
    min-height: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
  }

  .markdown-editor__carta-pane:not([hidden]) {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .markdown-editor__toolbar {
    display: flex;
    align-items: stretch;
    flex-shrink: 0;
    overflow: hidden;
  }

  .markdown-editor__toolbar .carta-toolbar-left {
    flex-shrink: 0;
  }

  .markdown-editor__toolbar .carta-filler {
    flex: 1;
    min-width: 0.35rem;
  }

  .markdown-editor__toolbar .carta-toolbar-right {
    flex-shrink: 0;
  }

  @media (max-width: 679px) {
    .markdown-editor__toolbar .carta-filler {
      min-width: 0.25rem;
    }
  }

  .markdown-editor__tab {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    position: relative;
  }

  .markdown-editor__tab[aria-selected="true"]::after {
    content: "";
    position: absolute;
    inset: 0 0 auto;
    border-block-start: 2px solid var(--carta-accent);
  }

  .markdown-editor__tab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.35rem;
    border-radius: 999px;
    font-size: 0.72rem;
    font-weight: 600;
    line-height: 1;
    background: color-mix(in srgb, var(--carta-muted) 16%, transparent);
    color: var(--carta-text);
  }

  .markdown-editor__tab[aria-selected="true"] .markdown-editor__tab-count {
    background: color-mix(in srgb, var(--carta-accent) 16%, transparent);
    color: var(--carta-accent);
  }

  .markdown-editor__carta-pane[hidden],
  .markdown-editor__attachments-pane[hidden] {
    display: none;
  }

  .markdown-editor :global(.carta-theme__github.carta-editor:focus-within) {
    outline: none;
  }

  /* Kill global textarea:focus-visible border/ring inside Carta */
  .markdown-editor :global(.carta-theme__github .carta-input textarea:focus-visible),
  .markdown-editor :global(.carta-theme__github .carta-input textarea:focus) {
    outline: none;
    border-color: transparent;
    box-shadow: none;
    --tw-ring-shadow: 0 0 #0000;
    --tw-ring-offset-shadow: 0 0 #0000;
  }

  .markdown-editor :global(.carta-theme__github .carta-wrapper) {
    padding: 1rem;
    flex-grow: 1;
    min-height: 0;
    min-width: 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-container) {
    min-height: 0;
    min-width: 0;
  }

  .markdown-editor :global(.carta-font-code) {
    font-family:
      ui-monospace,
      SFMono-Regular,
      "SF Mono",
      Menlo,
      Consolas,
      "Liberation Mono",
      monospace;
    font-size: 0.95rem;
    line-height: 1.55;
    letter-spacing: normal;
    color: var(--carta-text);
    caret-color: var(--carta-text);
  }

  /* ── Toolbar shell ── */
  .markdown-editor :global(.carta-theme__github .carta-toolbar) {
    height: 2.5rem !important;
    min-height: 2.5rem !important;
    max-height: 2.5rem !important;
    padding: 0;
    background: var(--carta-bg-toolbar);
    border-bottom: none;
    border-top-left-radius: var(--md-radius, 8px);
    border-top-right-radius: var(--md-radius, 8px);
    color: var(--carta-text);
    box-sizing: border-box;
    overflow-y: hidden;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left),
  .markdown-editor :global(.carta-theme__github .carta-toolbar-right),
  .markdown-editor :global(.carta-theme__github .carta-filler) {
    height: 100% !important;
    box-sizing: border-box;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button),
  .markdown-editor :global(.carta-theme__github .carta-toolbar-right),
  .markdown-editor :global(.carta-theme__github .carta-filler) {
    border-bottom: 1px solid var(--carta-border);
  }

  /*
   * Global `button` styles (padding/bg/hover) also hit Carta’s tab + icon
   * buttons. With padding 10px 18px on a 2rem icon, the SVG collapses to
   * nothing — toolbar looks empty. Reset them inside the editor chrome.
   */
  .markdown-editor
    :global(.carta-theme__github .carta-toolbar button:where(:not(.markdown-editor__overflow-item))),
  .markdown-editor :global(.carta-theme__github .carta-icons-menu button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0;
    margin: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    border: none;
    border-radius: 0;
    font-size: inherit;
    font-weight: inherit;
    line-height: 1;
    white-space: nowrap;
    transform: none;
    opacity: 1;
    filter: none;
    box-shadow: none;
    outline: none;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar button:hover),
  .markdown-editor :global(.carta-theme__github .carta-toolbar button:active),
  .markdown-editor :global(.carta-theme__github .carta-toolbar button.is-pressed),
  .markdown-editor :global(.carta-theme__github .carta-icons-menu button:hover),
  .markdown-editor :global(.carta-theme__github .carta-icons-menu button:active),
  .markdown-editor :global(.carta-theme__github .carta-icons-menu button.is-pressed) {
    transform: none;
    opacity: 1;
    filter: none;
  }

  /* ── Write / Preview tabs ── */
  .markdown-editor :global(.carta-theme__github .carta-toolbar-left) {
    display: flex;
    align-items: stretch;
    height: 100%;
    gap: 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left > *:first-child) {
    border-top-left-radius: var(--md-radius, 8px);
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left > *) {
    font-size: 0.95rem;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button) {
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 0 1rem;
    /* Keep border widths stable so active state doesn't flash a closed box */
    border: 1px solid transparent;
    border-bottom-color: var(--carta-border);
    background: transparent;
    color: var(--carta-muted);
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button:hover) {
    color: var(--carta-text);
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button:focus) {
    outline: none;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button:focus-visible) {
    outline: 2px solid var(--carta-accent);
    outline-offset: -2px;
  }

  .markdown-editor :global(.carta-theme__github .carta-toolbar-left button.carta-active) {
    background: var(--carta-bg);
    color: var(--carta-text);
    font-weight: 600;
    border-color: var(--carta-border);
    border-bottom-color: var(--carta-bg);
  }

  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:first-child) {
    border-left-color: transparent;
  }

  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:hover),
  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:active),
  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active.is-pressed) {
    background: var(--carta-bg);
    border-color: var(--carta-border);
    border-bottom-color: var(--carta-bg);
    transform: none;
    filter: none;
    opacity: 1;
  }

  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:first-child:hover),
  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:first-child:active),
  .markdown-editor
    :global(.carta-theme__github .carta-toolbar-left button.carta-active:first-child.is-pressed) {
    border-left-color: transparent;
  }

  /* ── Icon toolbar ── */
  .markdown-editor :global(.carta-theme__github .carta-toolbar-right) {
    display: flex;
    align-items: center;
    padding-right: 12px;
  }

  @media (max-width: 679px) {
    .markdown-editor :global(.carta-theme__github .carta-toolbar-left button) {
      padding: 0 0.72rem;
      font-size: 0.875rem;
    }

    .markdown-editor :global(.carta-theme__github .carta-toolbar-right) {
      padding-right: 6px;
    }
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon) {
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    min-width: 2rem;
    margin-left: 2px;
    padding: 0;
    border-radius: var(--md-radius-sm, 4px);
    background: transparent;
    color: var(--carta-muted);
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon:hover) {
    color: var(--carta-text);
    background: var(--hover-color);
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon svg) {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    display: block;
  }

  .markdown-editor :global(.carta-theme__github .carta-icons-menu) {
    padding: 8px;
    border: 1px solid var(--carta-border);
    border-radius: var(--md-radius, 8px);
    min-width: 180px;
    background: var(--carta-bg);
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon-full) {
    width: 100%;
    justify-content: flex-start;
    align-items: center;
    padding: 6px;
    margin-top: 2px;
    border-radius: var(--md-radius-sm, 4px);
    background: transparent;
    color: var(--carta-text);
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon-full:first-child) {
    margin-top: 0;
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon-full:hover) {
    background: var(--hover-color);
  }

  .markdown-editor :global(.carta-theme__github button.carta-icon-full span) {
    margin-left: 6px;
    color: var(--carta-text);
    font-size: 0.85rem;
  }

  /* ── Input / preview panes ── */
  .markdown-editor :global(.carta-theme__github .carta-input),
  .markdown-editor :global(.carta-theme__github .carta-renderer) {
    min-height: calc(var(--editor-min-height, 280px) - 2.5rem);
    max-height: min(36rem, calc(100dvh - 14rem));
    height: auto;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    overflow: auto;
    overscroll-behavior: auto;
    color: var(--carta-text);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer:not([style*="display: none"])) {
    display: block !important;
  }

  .markdown-editor :global(.carta-theme__github .carta-input ::placeholder),
  .markdown-editor :global(.carta-theme__github .carta-input textarea::placeholder) {
    color: color-mix(in srgb, var(--carta-muted) 75%, transparent) !important;
    opacity: 1;
  }

  /* Keep Carta's overlay textarea transparent so Shiki's .carta-highlight shows through cleanly. */
  .markdown-editor :global(.carta-theme__github .carta-input textarea) {
    color: transparent;
    background: transparent;
    caret-color: var(--carta-text);
  }

  .markdown-editor :global(.carta-theme__github .carta-input textarea::selection) {
    background: var(--selection-color);
    color: transparent;
  }

  .markdown-editor :global(.carta-theme__github .carta-input pre),
  .markdown-editor :global(.carta-theme__github .carta-input code) {
    color: inherit;
    background: transparent;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    letter-spacing: inherit;
    tab-size: inherit;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer) {
    line-height: 1.75;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer a) {
    color: var(--carta-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer p) {
    margin: 1.25em 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer h1),
  .markdown-editor :global(.carta-theme__github .carta-renderer h2),
  .markdown-editor :global(.carta-theme__github .carta-renderer h3),
  .markdown-editor :global(.carta-theme__github .carta-renderer h4) {
    margin: 1.1em 0 0.5em;
    line-height: 1.3;
    font-weight: 650;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer blockquote) {
    border-left: 3px solid var(--carta-accent);
    margin: 0.75em 0;
    padding-left: var(--md-space, 12px);
    color: var(--carta-muted);
    font-style: italic;
  }

  /* Tailwind preflight zeroes list markers — restore them in the preview */
  .markdown-editor :global(.carta-theme__github .carta-renderer ul),
  .markdown-editor :global(.carta-theme__github .carta-renderer ol) {
    margin: 0.75em 0;
    padding-left: 1.5em;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer ul) {
    list-style-type: disc;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer ol) {
    list-style-type: decimal;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li) {
    margin: 0.25em 0;
    padding-left: 0.25em;
    display: list-item;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li > p) {
    margin: 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li > p + p) {
    margin-top: 0.4em;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li.task-list-item),
  .markdown-editor :global(.carta-theme__github .carta-renderer li:has(> input[type="checkbox"], > p > input[type="checkbox"])) {
    list-style-type: none;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li.task-list-item input[type="checkbox"]),
  .markdown-editor :global(.carta-theme__github .carta-renderer li input[type="checkbox"]) {
    width: 15px;
    height: 15px;
    margin: 0 0.35em 0 -1.35em;
    vertical-align: -0.18em;
    accent-color: var(--carta-accent);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li:not(.task-list-item):not(:has(> input[type="checkbox"], > p > input[type="checkbox"])) + li:is(.task-list-item, :has(> input[type="checkbox"], > p > input[type="checkbox"]))),
  .markdown-editor :global(.carta-theme__github .carta-renderer li:is(.task-list-item, :has(> input[type="checkbox"], > p > input[type="checkbox"])) + li:not(.task-list-item):not(:has(> input[type="checkbox"], > p > input[type="checkbox"]))) {
    margin-top: 0.9em;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li::marker) {
    color: var(--carta-muted);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer li > ul),
  .markdown-editor :global(.carta-theme__github .carta-renderer li > ol) {
    margin: 0.35em 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer ul ul) {
    list-style-type: circle;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer ul ul ul) {
    list-style-type: square;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer ol ol) {
    list-style-type: lower-alpha;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer hr) {
    border: none;
    border-top: 1px solid var(--carta-border);
    margin: 1.25em 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer img),
  .markdown-editor :global(.carta-theme__github .carta-renderer iframe) {
    max-width: 100%;
    border-radius: var(--md-radius, 8px);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer iframe) {
    display: block;
    margin: 1.25em 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer code) {
    color: var(--carta-text);
    background: color-mix(in srgb, var(--md-muted, #59636e) 10%, transparent);
    padding: 2px 6px;
    border-radius: var(--md-radius-sm, 4px);
    font-size: 0.875em;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer pre) {
    background: color-mix(in srgb, var(--md-muted, #59636e) 8%, var(--md-surface, #ffffff));
    border: 1px solid var(--carta-border);
    padding: var(--md-space, 12px);
    border-radius: var(--md-radius, 8px);
    overflow-x: auto;
    font-size: 0.875rem;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer pre code) {
    background: none;
    padding: 0;
  }

  /*
   * Carta’s docs use `html.dark`; some apps use `data-theme="dark"`.
   * Map both so Shiki dual-theme tokens stay readable.
   */
  :global(html[data-theme="dark"]) .markdown-editor :global(.shiki),
  :global(html[data-theme="dark"]) .markdown-editor :global(.shiki span),
  :global(html.dark) .markdown-editor :global(.shiki),
  :global(html.dark) .markdown-editor :global(.shiki span) {
    color: var(--shiki-dark) !important;
    background-color: transparent !important;
  }

  :global(html[data-theme="dark"]) .markdown-editor :global(.carta-renderer code),
  :global(html.dark) .markdown-editor :global(.carta-renderer code) {
    color: var(--shiki-dark, var(--md-text, #1f2328));
  }

  :global(html[data-theme="dark"]) .markdown-editor :global(.carta-renderer pre code),
  :global(html.dark) .markdown-editor :global(.carta-renderer pre code) {
    color: var(--shiki-dark, var(--md-text, #1f2328));
  }

  /*
   * The slash menu portals to document.body (carta.bindToCaret), so theme
   * via CSS variables that the plugin default styles already consume.
   */
  :global(.carta-slash) {
    --background: var(--md-surface, #ffffff);
    --contrast-background: color-mix(in srgb, var(--md-muted, #59636e) 8%, var(--md-surface, #ffffff));
    --hover-background: color-mix(in srgb, var(--md-muted, #59636e) 12%, transparent);
    --group-color: var(--md-muted, #59636e);
    --title-color: var(--md-text, #1f2328);
    --description-color: var(--md-muted, #59636e);
    border: 1px solid var(--md-border, #d1d9e0);
    border-radius: var(--md-radius, 8px);
    box-shadow: var(--md-shadow, 0 8px 24px rgb(0 0 0 / 12%));
  }

  @media (pointer: coarse) {
    .markdown-editor :global(.carta-font-code),
    .markdown-editor__fallback-input {
      font-size: 16px;
    }
  }

  .markdown-editor__image-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0.25rem;
    gap: 0.2rem;
    flex-wrap: wrap;
    max-width: calc(100vw - 16px);
    align-items: center;
    border: 1px solid var(--md-border, #d1d9e0);
    border-radius: 0.6rem;
    background: var(--md-surface, #ffffff);
    color: var(--md-text, #1f2328);
    box-shadow: 0 8px 22px rgba(15, 23, 42, 0.16);
    z-index: 1250;
    overflow: visible;
  }

  .markdown-editor__image-menu[data-open="false"] {
    display: none;
  }

  .markdown-editor__image-menu[data-open="true"] {
    display: flex;
  }

  .markdown-editor__mention-menu[data-open="true"] {
    flex-direction: column;
    align-items: stretch;
    flex-wrap: nowrap;
    gap: 0;
    min-width: 12rem;
    max-width: min(24rem, calc(100vw - 16px));
    max-height: 14rem;
    overflow-y: auto;
  }

  .markdown-editor__mention-item {
    padding: 0.35rem 0.6rem;
    border-radius: 0.4rem;
    cursor: pointer;
    font-size: 0.875rem;
  }

  .markdown-editor__mention-item[data-active="true"] {
    background: color-mix(in srgb, var(--md-accent, #0969da) 14%, transparent);
  }

  .markdown-editor__table-menu-group {
    display: inline-flex;
    gap: 0.1rem;
    padding-right: 0.3rem;
    margin-right: 0.1rem;
    border-right: 1px solid var(--md-border, #d1d9e0);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    margin: 1em 0;
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer th),
  .markdown-editor :global(.carta-theme__github .carta-renderer td) {
    padding: 0.4em 0.75em;
    border: 1px solid var(--carta-border);
  }

  .markdown-editor :global(.carta-theme__github .carta-renderer th) {
    font-weight: 600;
    background: color-mix(in srgb, var(--carta-border) 35%, transparent);
  }

  .markdown-editor__image-menu-btn {
    padding: 0.28rem 0.55rem;
    border: none;
    border-radius: 0.4rem;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    text-transform: capitalize;
    cursor: pointer;
  }

  .markdown-editor__image-menu-btn:hover {
    background: color-mix(in srgb, #0284c7 10%, transparent);
  }

  .markdown-editor__image-menu-btn[data-active="true"],
  .markdown-editor__image-menu-free[data-active="true"] {
    background: color-mix(in srgb, #0284c7 18%, transparent);
    color: #0369a1;
  }

  .markdown-editor__image-menu-free {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding-inline: 0.25rem;
    border-radius: 0.4rem;
    font-size: 0.74rem;
  }

  .markdown-editor__image-menu-free input {
    width: 4.2rem;
    padding: 0.2rem 0.3rem;
    border: 1px solid var(--md-border, #d1d9e0);
    border-radius: 0.3rem;
    background: transparent;
    color: inherit;
    font: inherit;
  }

  :global(html[data-theme="dark"]) .markdown-editor__image-menu,
  :global(html.dark) .markdown-editor__image-menu {
    background: #1e293b;
    color: #f8fafc;
    border-color: rgba(56, 189, 248, 0.42);
  }

  :global(html[data-theme="dark"]) .markdown-editor__image-menu-btn[data-active="true"],
  :global(html.dark) .markdown-editor__image-menu-btn[data-active="true"] {
    color: #7dd3fc;
  }

  .markdown-editor__link-action {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    border: none;
    background: transparent;
    z-index: 1250;
    overflow: visible;
  }

  .markdown-editor__link-action:not(.is-open) {
    display: none;
  }

  .markdown-editor__link-action.is-open,
  .markdown-editor__link-action:is(:popover-open, :global(.\:popover-open)) {
    display: block;
  }

  .markdown-editor__link-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.36rem 0.72rem;
    border-radius: 9999px;
    border: 1px solid color-mix(in srgb, #0284c7 35%, var(--md-border, #d1d9e0));
    background: var(--md-surface, #ffffff);
    color: var(--md-text, #1f2328);
    font-family: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
    box-shadow:
      0 8px 22px rgba(15, 23, 42, 0.16),
      0 2px 6px rgba(15, 23, 42, 0.08);
    transition:
      background-color 0.14s ease,
      border-color 0.14s ease,
      transform 0.12s ease;
  }

  .markdown-editor__link-action-btn:hover:not(:disabled) {
    background: color-mix(in srgb, #0284c7 8%, var(--md-surface, #ffffff));
    border-color: #0284c7;
  }

  .markdown-editor__link-action-btn:active:not(:disabled) {
    transform: scale(0.97);
  }

  .markdown-editor__link-action-btn:disabled {
    opacity: 0.75;
    cursor: progress;
  }

  :global(html[data-theme="dark"]) .markdown-editor__link-action-btn,
  :global(html.dark) .markdown-editor__link-action-btn {
    background: #1e293b;
    color: #f8fafc;
    border-color: rgba(56, 189, 248, 0.42);
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.45);
  }

  :global(html[data-theme="dark"]) .markdown-editor__link-action-btn:hover:not(:disabled),
  :global(html.dark) .markdown-editor__link-action-btn:hover:not(:disabled) {
    background: #283548;
    border-color: #38bdf8;
  }

  .markdown-editor__link-action-icon {
    font-size: 0.84rem;
    line-height: 1;
  }

  .markdown-editor :global(.carta-renderer a[data-link-details="true"]) {
    text-decoration-style: dotted;
    text-underline-offset: 3px;
  }

  /* ── Write-mode hovered link highlight (mirrors View note link hover palette) ── */
  :global(::highlight(editor-hovered-link)) {
    background-color: rgba(2, 132, 199, 0.14);
    color: #0369a1;
    text-decoration-line: underline;
    text-decoration-color: #0284c7;
    text-underline-offset: 2px;
  }

  :global(::highlight(editor-hovered-link-details)) {
    background-color: rgba(2, 132, 199, 0.14);
    color: #0369a1;
    text-decoration-line: underline;
    text-decoration-style: dotted;
    text-decoration-color: #0284c7;
    text-underline-offset: 3px;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"]) ::highlight(editor-hovered-link)),
    :global(:root:not([data-theme="light"]) ::highlight(editor-hovered-link-details)) {
      background-color: rgba(56, 189, 248, 0.22);
      color: #7dd3fc;
      text-decoration-color: #38bdf8;
    }
  }

  :global(html[data-theme="dark"] ::highlight(editor-hovered-link)),
  :global(html.dark ::highlight(editor-hovered-link)),
  :global(html[data-theme="dark"] ::highlight(editor-hovered-link-details)),
  :global(html.dark ::highlight(editor-hovered-link-details)) {
    background-color: rgba(56, 189, 248, 0.22);
    color: #7dd3fc;
    text-decoration-color: #38bdf8;
  }

  .markdown-editor :global(.markdown-editor__link-highlight-layer) {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }

  .markdown-editor :global(.markdown-editor__link-highlight-box) {
    position: absolute;
    border-radius: 3px;
    background: rgba(2, 132, 199, 0.14);
    border-bottom: 1.5px solid #0284c7;
    box-sizing: border-box;
    pointer-events: none;
  }

  .markdown-editor :global(.markdown-editor__link-highlight-box[data-has-details="true"]) {
    border-bottom-style: dotted;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .markdown-editor :global(.markdown-editor__link-highlight-box) {
      background: rgba(56, 189, 248, 0.22);
      border-bottom-color: #38bdf8;
    }
  }

  :global(html[data-theme="dark"]) .markdown-editor :global(.markdown-editor__link-highlight-box),
  :global(html.dark) .markdown-editor :global(.markdown-editor__link-highlight-box) {
    background: rgba(56, 189, 248, 0.22);
    border-bottom-color: #38bdf8;
  }

  /* ── Toolbar Overflow ("...") Button & Top-Layer Popover Menu ── */
  .markdown-editor .markdown-editor__overflow-btn.is-open {
    color: var(--carta-text);
    background: var(--hover-color);
  }

  .markdown-editor .markdown-editor__overflow-btn:focus-visible {
    outline: 2px solid #0284c7;
    outline-offset: -2px;
  }

  .markdown-editor .markdown-editor__overflow-menu {
    min-width: 196px;
    max-width: calc(100vw - 16px);
    max-height: min(560px, calc(100dvh - 100px));
    overflow-y: auto;
    padding: 4px;
    border-radius: 10px;
    border: 1px solid var(--md-border, #d1d9e0);
    background: var(--md-surface, #ffffff);
    color: var(--md-text, #1f2328);
    box-shadow:
      0 10px 28px rgba(15, 23, 42, 0.16),
      0 2px 8px rgba(15, 23, 42, 0.08);
    z-index: 1260;
  }

  .markdown-editor .markdown-editor__overflow-menu:is(:popover-open, :global(.\:popover-open)) {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  @supports (position-area: block-end) {
    .markdown-editor .markdown-editor__overflow-menu {
      position: fixed;
      inset: auto;
      margin: 8px 0 0;
      max-block-size: calc(100% - 14px);
      position-area: block-end span-inline-start;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  @supports not (position-area: block-end) {
    .markdown-editor .markdown-editor__overflow-menu {
      position: fixed;
      inset: auto;
      margin: 0;
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    .markdown-editor .markdown-editor__overflow-menu {
      opacity: 0;
      translate: 0 -4px;
      transition: opacity, translate, display, overlay;
      transition-duration: 120ms;
      transition-timing-function: ease-out;
      transition-behavior: allow-discrete;
    }

    .markdown-editor .markdown-editor__overflow-menu:is(:popover-open, :global(.\:popover-open)) {
      opacity: 1;
      translate: 0 0;
    }

    @starting-style {
      .markdown-editor .markdown-editor__overflow-menu:is(:popover-open, :global(.\:popover-open)) {
        opacity: 0;
        translate: 0 -4px;
      }
    }
  }

  :global(html[data-theme="dark"]) .markdown-editor .markdown-editor__overflow-menu,
  :global(html.dark) .markdown-editor .markdown-editor__overflow-menu {
    background: #18181b;
    border-color: rgba(255, 255, 255, 0.14);
    color: #f1f5f9;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
  }

  .markdown-editor
    .carta-theme__github
    .markdown-editor__overflow-menu
    button.markdown-editor__overflow-item {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 0.65rem;
    width: 100%;
    min-height: 34px;
    padding: 0.38rem 0.7rem;
    margin: 0;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 0.84rem;
    font-weight: 500;
    line-height: 1.25;
    text-align: left;
    cursor: pointer;
    touch-action: manipulation;
    user-select: none;
    transform: none;
    opacity: 1;
    filter: none;
    box-shadow: none;
    transition: background-color 120ms ease, color 120ms ease;
  }

  @media (hover: hover) and (pointer: fine) {
    .markdown-editor
      .carta-theme__github
      .markdown-editor__overflow-menu
      button.markdown-editor__overflow-item:hover {
      background: color-mix(in srgb, var(--md-muted, #59636e) 12%, transparent);
      color: var(--md-text, #1f2328);
      opacity: 1;
    }

    :global(html[data-theme="dark"])
      .markdown-editor
      .carta-theme__github
      .markdown-editor__overflow-menu
      button.markdown-editor__overflow-item:hover,
    :global(html.dark)
      .markdown-editor
      .carta-theme__github
      .markdown-editor__overflow-menu
      button.markdown-editor__overflow-item:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
      opacity: 1;
    }
  }

  .markdown-editor
    .carta-theme__github
    .markdown-editor__overflow-menu
    button.markdown-editor__overflow-item:active {
    background: color-mix(in srgb, var(--md-muted, #59636e) 18%, transparent);
    transform: none;
    opacity: 1;
  }

  .markdown-editor
    .carta-theme__github
    .markdown-editor__overflow-menu
    button.markdown-editor__overflow-item:focus-visible {
    outline: 2px solid #0284c7;
    outline-offset: -2px;
    background: color-mix(in srgb, #0284c7 10%, transparent);
  }

  .markdown-editor__overflow-item-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--carta-muted);
  }

  .markdown-editor__overflow-item-icon :global(svg) {
    width: 16px;
    height: 16px;
    display: block;
  }

  .markdown-editor__overflow-item-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
