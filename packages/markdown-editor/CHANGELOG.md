# @startdoing/markdown-editor

## 0.2.0

New props (all optional; existing usage is unchanged):

- `mentions`: trigger autocomplete such as `@name`. `{ trigger = "@", search(query), insert(item), label(item) }`.
  ArrowUp/ArrowDown move, Enter or Tab picks, Escape closes (and does not reach parent dialogs).
  The component is now generic over the item type. New exports: `foldAccents`, `findMentionMatch`, `MentionConfig`.
- `tabIndents` (default `true`): set `false` so Tab moves focus instead of indenting.
- `ariaLabel`, `ariaLabelledby`: accessible name for the textarea.
- `toolbar: { hide }`: hide default toolbar buttons by id (`ToolbarButtonId`), e.g. `["code", "strikethrough", "taskList"]`.
- `labels.toolbar` and `labels.suggestions`: accessible names for the toolbar and the mentions popup.

Fixes:

- Arrow-key tab navigation only includes rendered tabs (no hidden Attachments tab).
- Arrow-key tab navigation keeps focus on the tab; only a click on Write moves focus into the editor.
- Escape closes only the overflow menu, not a parent dialog.
- The formatting buttons are a `role="toolbar"` with an accessible name.

## 0.1.0

- Initial release: Svelte 5 Markdown editor with opt-in features (`richPaste`, `tables`,
  `imageSize`, `embeds`, `linkPreview`, `attachments`, `pasteImageUpload`), storage adapter,
  render/sanitize pipeline, server attachment handlers and an S3/R2 storage adapter.
