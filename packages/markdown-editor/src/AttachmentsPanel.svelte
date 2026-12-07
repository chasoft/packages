<script lang="ts">
  import {
    type AttachmentCategory,
    formatAttachmentBytes,
    suggestRenamedFilename,
  } from "./core/attachment-refs.js"

  export interface EditorAttachmentItem {
    url: string
    filename: string
    extLabel: string
    category: AttachmentCategory
    mime: string
    assetId: string | null
    thumbnailUrl: string | null
    size: number | null
    width: number | null
    height: number | null
    isSessionUpload: boolean
    isSharedElsewhere: boolean
    isRenamedPendingSave: boolean
  }

  interface Props {
    items: EditorAttachmentItem[]
    isResolving?: boolean
    pendingCount?: number
    busyUrl?: string | null
    onRename: (item: EditorAttachmentItem, nextFilename: string) => Promise<void> | void
    onReplace: (item: EditorAttachmentItem, file: File) => Promise<void> | void
    onRemove: (item: EditorAttachmentItem) => Promise<void> | void
    onAddFile?: (file: File) => Promise<void> | void
    canRename?: boolean
    canReplace?: boolean
    /** MIME types for the replace / add file pickers. */
    accept?: readonly string[]
  }

  let {
    items,
    isResolving = false,
    pendingCount = 0,
    busyUrl = null,
    onRename,
    onReplace,
    onRemove,
    onAddFile,
    canRename = true,
    canReplace = true,
    accept = ["image/png", "image/jpeg", "image/webp", "image/gif"],
  }: Props = $props()
  const acceptAttr = $derived(accept.join(","))

  let renamingUrl = $state<string | null>(null)
  let renameDraft = $state("")
  let replaceTarget = $state<EditorAttachmentItem | null>(null)
  let replaceInputEl = $state<HTMLInputElement | null>(null)
  let addInputEl = $state<HTMLInputElement | null>(null)

  const ACCEPT_TYPES =
    "image/png,image/jpeg,image/gif,image/svg+xml,image/webp,image/avif,video/mp4,video/webm,video/quicktime,audio/*,application/pdf"

  function isVideo(item: EditorAttachmentItem): boolean {
    if (item.mime.toLowerCase().startsWith("video/")) return true
    return ["MP4", "WEBM", "MOV", "M4V", "OGV"].includes(item.extLabel)
  }

  function formatMeta(item: EditorAttachmentItem): string {
    const parts: string[] = [item.extLabel]
    const sizeText = formatAttachmentBytes(item.size)
    if (sizeText) parts.push(sizeText)
    if (item.width && item.height) parts.push(`${item.width}×${item.height}`)
    if (!item.assetId) parts.push("External")
    return parts.join(" · ")
  }

  function startRename(item: EditorAttachmentItem) {
    renamingUrl = item.url
    renameDraft = item.filename
  }

  function cancelRename() {
    renamingUrl = null
    renameDraft = ""
  }

  async function submitRename(item: EditorAttachmentItem) {
    const next = suggestRenamedFilename(item.filename, renameDraft)
    renamingUrl = null
    renameDraft = ""
    if (!next || next === item.filename) return
    await onRename(item, next)
  }

  function triggerReplace(item: EditorAttachmentItem) {
    replaceTarget = item
    replaceInputEl?.click()
  }

  async function handleReplaceFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    const target = replaceTarget
    replaceTarget = null
    input.value = ""
    if (!file || !target) return
    await onReplace(target, file)
  }

  async function handleAddFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file || !onAddFile) return
    await onAddFile(file)
  }

  function selectStemOnFocus(node: HTMLInputElement) {
    node.focus()
    const dot = node.value.lastIndexOf(".")
    if (dot > 0) {
      node.setSelectionRange(0, dot)
    } else {
      node.select()
    }
  }
</script>

<div class="att-panel">
  <input
    bind:this={replaceInputEl}
    type="file"
    accept={acceptAttr}
    class="sr-only"
    tabindex="-1"
    onchange={handleReplaceFileChange}
  />

  {#if onAddFile}
    <input
      bind:this={addInputEl}
      type="file"
      accept={acceptAttr}
      class="sr-only"
      tabindex="-1"
      onchange={handleAddFileChange}
    />
  {/if}

  {#if items.length === 0}
    <div class="att-empty">
      <p class="att-empty__text">
        No attachments in this note yet. Paste an image, drop a file, or attach one below.
      </p>
      {#if onAddFile}
        <button
          type="button"
          class="att-add-btn"
          onclick={() => addInputEl?.click()}
        >
          + Attach File
        </button>
      {/if}
    </div>
  {:else}
    <div class="att-toolbar-meta">
      <span class="att-toolbar-meta__summary">
        {items.length} {items.length === 1 ? "attachment" : "attachments"}
        {#if isResolving}
          <span class="att-resolving">· Loading details…</span>
        {/if}
      </span>
      {#if onAddFile}
        <button
          type="button"
          class="att-add-btn att-add-btn--compact"
          onclick={() => addInputEl?.click()}
        >
          + Attach File
        </button>
      {/if}
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="att-table-wrap"
      tabindex="0"
      role="region"
      aria-label="Note attachments"
    >
      <table class="att-table">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Details</th>
            <th scope="col" class="att-col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          {#each items as item (item.url)}
            {@const isBusy = busyUrl === item.url}
            {@const isRenaming = renamingUrl === item.url}
            <tr data-busy={isBusy ? "true" : undefined}>
              <th scope="row" class="att-cell-file">
                <div class="att-file-row">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="att-thumb"
                    title="Open {item.filename}"
                  >
                    {#if item.category === "media" && isVideo(item)}
                      <span class="att-thumb-icon" aria-hidden="true">🎬</span>
                    {:else if item.category === "media"}
                      <img
                        src={item.thumbnailUrl || item.url}
                        alt={item.filename}
                        loading="lazy"
                      />
                    {:else if item.category === "audio"}
                      <span class="att-thumb-icon" aria-hidden="true">🎵</span>
                    {:else}
                      <span class="att-thumb-icon" aria-hidden="true">📄</span>
                    {/if}
                  </a>

                  <div class="att-file-info">
                    {#if isRenaming}
                      <div class="att-rename-box">
                        <input
                          type="text"
                          class="att-rename-input"
                          aria-label="New filename"
                          bind:value={renameDraft}
                          {@attach selectStemOnFocus}
                          onkeydown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              e.stopPropagation()
                              void submitRename(item)
                            } else if (e.key === "Escape") {
                              e.preventDefault()
                              e.stopPropagation()
                              cancelRename()
                            }
                          }}
                        />
                        <button
                          type="button"
                          class="att-btn att-btn--primary"
                          onclick={() => void submitRename(item)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          class="att-btn"
                          onclick={cancelRename}
                        >
                          Cancel
                        </button>
                      </div>
                    {:else}
                      <div class="att-name-line">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="att-filename"
                          title={item.filename}
                        >
                          {item.filename}
                        </a>
                        {#if item.isSessionUpload}
                          <span class="att-badge att-badge--new">New</span>
                        {/if}
                        {#if item.isRenamedPendingSave}
                          <span class="att-badge att-badge--pending">Renamed</span>
                        {/if}
                        {#if item.isSharedElsewhere}
                          <span
                            class="att-badge att-badge--shared"
                            title="Also referenced by another note or post"
                          >
                            Shared
                          </span>
                        {/if}
                      </div>
                    {/if}
                  </div>
                </div>
              </th>

              <td class="att-cell-details">
                <span class="att-details-text">{formatMeta(item)}</span>
              </td>

              <td class="att-cell-actions">
                <div class="att-actions">
                  {#if canRename}
                    <button
                      type="button"
                      class="att-btn"
                      disabled={isBusy || isRenaming}
                      onclick={() => startRename(item)}
                    >
                      Rename
                    </button>
                  {/if}
                  {#if canReplace}
                    <button
                      type="button"
                      class="att-btn"
                      disabled={isBusy}
                      onclick={() => triggerReplace(item)}
                    >
                      {isBusy ? "Working…" : "Replace"}
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="att-btn att-btn--danger"
                    disabled={isBusy}
                    onclick={() => void onRemove(item)}
                  >
                    Remove
                  </button>
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  {#if pendingCount > 0}
    <div class="att-pending-note" role="status">
      {pendingCount} storage {pendingCount === 1 ? "change" : "changes"} queued — save the note to finalize, or cancel to keep original files.
    </div>
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .att-panel {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    min-height: calc(var(--editor-min-height, 280px) - 2.5rem);
    max-height: min(36rem, calc(100dvh - 14rem));
    padding: 0.85rem 1rem;
    box-sizing: border-box;
    overflow: hidden;
    background: var(--carta-bg, var(--md-surface, #ffffff));
    color: var(--carta-text, var(--md-text, #1f2328));
  }

  .att-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    text-align: center;
    padding: 2rem 1rem;
    color: var(--carta-muted, var(--md-muted, #59636e));
  }

  .att-empty__text {
    margin: 0;
    max-width: 34ch;
    font-size: 0.88rem;
    line-height: 1.5;
  }

  .att-toolbar-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    flex-shrink: 0;
  }

  .att-toolbar-meta__summary {
    font-size: 0.78rem;
    color: var(--carta-muted, var(--md-muted, #59636e));
    font-weight: 500;
  }

  .att-resolving {
    opacity: 0.8;
  }

  .att-add-btn {
    padding: 0.38rem 0.75rem;
    font-size: 0.8rem;
    font-weight: 600;
    border-radius: 6px;
    border: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    background: color-mix(in srgb, var(--carta-muted, #64748b) 8%, var(--carta-bg, #ffffff));
    color: var(--carta-text, var(--md-text, #1f2328));
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .att-add-btn:hover {
    background: color-mix(in srgb, var(--carta-muted, #64748b) 14%, var(--carta-bg, #ffffff));
  }

  .att-add-btn--compact {
    padding: 0.25rem 0.6rem;
    font-size: 0.75rem;
  }

  .att-table-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
    max-inline-size: 100%;
    border: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    border-radius: 8px;
    container-type: inline-size;
  }

  .att-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 0.84rem;
    --label-details: "Details";
    --label-actions: "Actions";
  }

  .att-table thead {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    background: color-mix(in srgb, var(--carta-muted, #64748b) 8%, var(--carta-bg, #ffffff));
  }

  .att-table thead th {
    text-align: left;
    padding: 0.55rem 0.75rem;
    font-size: 0.73rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--carta-muted, var(--md-muted, #59636e));
    border-bottom: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    white-space: nowrap;
  }

  .att-col-actions {
    text-align: right !important;
  }

  .att-table tbody tr {
    transition: background-color 0.12s ease;
  }

  .att-table tbody tr:hover {
    background: color-mix(in srgb, var(--carta-muted, #64748b) 5%, transparent);
  }

  .att-table tbody tr[data-busy="true"] {
    opacity: 0.65;
  }

  .att-table tbody th,
  .att-table tbody td {
    padding: 0.55rem 0.75rem;
    vertical-align: middle;
    border-bottom: 1px solid color-mix(in srgb, var(--carta-border, #e2e8f0) 65%, transparent);
  }

  .att-table tbody tr:last-child th,
  .att-table tbody tr:last-child td {
    border-bottom: none;
  }

  .att-cell-file {
    text-align: left;
    font-weight: 500;
    min-width: 0;
  }

  .att-file-row {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    min-width: 0;
  }

  .att-thumb {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 6px;
    border: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    background: color-mix(in srgb, var(--carta-muted, #64748b) 8%, transparent);
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-decoration: none;
  }

  .att-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .att-thumb-icon {
    font-size: 1.05rem;
    line-height: 1;
  }

  .att-file-info {
    flex: 1;
    min-width: 0;
  }

  .att-name-line {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
    min-width: 0;
  }

  .att-filename {
    color: var(--carta-text, var(--md-text, #1f2328));
    font-weight: 600;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 24ch;
  }

  .att-filename:hover {
    color: var(--carta-accent, #0284c7);
    text-decoration: underline;
  }

  .att-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.08rem 0.38rem;
    border-radius: 999px;
    font-size: 0.66rem;
    font-weight: 600;
    line-height: 1.3;
    letter-spacing: 0.01em;
    flex-shrink: 0;
  }

  .att-badge--new {
    background: color-mix(in srgb, #0284c7 14%, transparent);
    color: #0284c7;
  }

  .att-badge--pending {
    background: color-mix(in srgb, #d97706 16%, transparent);
    color: #b45309;
  }

  .att-badge--shared {
    background: color-mix(in srgb, #7c3aed 14%, transparent);
    color: #6d28d9;
  }

  .att-rename-box {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
  }

  .att-rename-input {
    min-width: 11rem;
    flex: 1;
    padding: 0.28rem 0.5rem;
    font-size: 0.82rem;
    border-radius: 5px;
    border: 1px solid var(--carta-accent, #0284c7);
    background: var(--carta-bg, var(--md-surface, #ffffff));
    color: var(--carta-text, var(--md-text, #1f2328));
  }

  .att-rename-input:focus {
    outline: none;
  }

  .att-cell-details {
    white-space: nowrap;
    color: var(--carta-muted, var(--md-muted, #59636e));
    font-size: 0.78rem;
  }

  .att-cell-actions {
    text-align: right;
    white-space: nowrap;
  }

  .att-actions {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.35rem;
  }

  .att-btn {
    padding: 0.25rem 0.55rem;
    font-size: 0.75rem;
    font-weight: 600;
    border-radius: 5px;
    border: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    background: var(--carta-bg, var(--md-surface, #ffffff));
    color: var(--carta-text, var(--md-text, #1f2328));
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }

  .att-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--carta-muted, #64748b) 10%, var(--carta-bg, #ffffff));
  }

  .att-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .att-btn--primary {
    background: var(--carta-accent, #0284c7);
    border-color: var(--carta-accent, #0284c7);
    color: #ffffff;
  }

  .att-btn--primary:hover:not(:disabled) {
    opacity: 0.92;
    background: var(--carta-accent, #0284c7);
  }

  .att-btn--danger {
    color: #dc2626;
    border-color: color-mix(in srgb, #dc2626 30%, var(--carta-border, #cbd5e1));
  }

  .att-btn--danger:hover:not(:disabled) {
    background: color-mix(in srgb, #dc2626 10%, transparent);
    border-color: #ef4444;
  }

  .att-pending-note {
    flex-shrink: 0;
    padding: 0.45rem 0.7rem;
    border-radius: 6px;
    font-size: 0.76rem;
    font-weight: 500;
    color: #92400e;
    background: color-mix(in srgb, #f59e0b 12%, var(--carta-bg, #ffffff));
    border: 1px solid color-mix(in srgb, #f59e0b 32%, transparent);
  }

  :global([data-theme="dark"]) .att-badge--new {
    color: #38bdf8;
  }

  :global([data-theme="dark"]) .att-badge--pending {
    color: #fbbf24;
  }

  :global([data-theme="dark"]) .att-badge--shared {
    color: #c4b5fd;
  }

  :global([data-theme="dark"]) .att-btn--danger {
    color: #f87171;
  }

  :global([data-theme="dark"]) .att-pending-note {
    color: #fcd34d;
    background: rgba(245, 158, 11, 0.12);
    border-color: rgba(245, 158, 11, 0.28);
  }

  @container (width < 520px) {
    .att-table,
    .att-table thead,
    .att-table tbody,
    .att-table tr,
    .att-table th,
    .att-table td {
      display: block;
    }

    .att-table thead {
      display: none;
    }

    .att-table tbody tr {
      padding: 0.65rem 0.75rem;
      border-bottom: 1px solid var(--carta-border, var(--md-border, #d1d9e0));
    }

    .att-table tbody tr:last-child {
      border-bottom: none;
    }

    .att-table tbody th,
    .att-table tbody td {
      padding: 0.22rem 0;
      border-bottom: none;
      text-align: left;
    }

    .att-cell-details::before {
      content: var(--label-details) ": ";
      font-weight: 600;
      color: var(--carta-text, var(--md-text, #1f2328));
    }

    .att-actions {
      justify-content: flex-start;
      flex-wrap: wrap;
    }

    .att-filename {
      max-width: 100%;
    }
  }
</style>
