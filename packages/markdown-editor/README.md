# @startdoing/markdown-editor

A Markdown editor for Svelte 5 apps, built on [Carta](https://github.com/BearToCode/carta).
It ships a storage adapter, one render/sanitize pipeline for preview and published output,
and server handlers for attachments.

```sh
npm i @startdoing/markdown-editor
# only for the S3/R2 storage adapter:
npm i aws4fetch
```

```svelte
<script lang="ts">
  import { MarkdownEditor } from "@startdoing/markdown-editor"
  let value = $state("")
</script>

<MarkdownEditor bind:value label="Body" render={myRender} features={{ tables: true }} />
```

**Basic by default.** Without `features` you get the toolbar (bold, italic, link, lists,
heading, code, quote), Write/Preview tabs, and plain upload (paperclip, drag-drop) when an
`adapter` is given. Everything else is opt-in.

## Entry points

| Import                                  | Contents                                                                                     | Runs in          |
| --------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------- |
| `@startdoing/markdown-editor`           | `MarkdownEditor`, types, `createFetchAdapter`, all of `/render`                              | browser (Svelte) |
| `@startdoing/markdown-editor/render`    | `prepareMarkdown`, `finishHtml`, `renderWithFeatures`, `sanitizePolicy`, embeds, image sizes | anywhere         |
| `@startdoing/markdown-editor/server`    | `createAttachmentHandlers`, `safeFetch`, `unfurlHtml`, `sniffImageType`                      | server           |
| `@startdoing/markdown-editor/server/s3` | `createS3Storage` (S3, R2, MinIO, Garage; needs `aws4fetch`)                                 | server           |

## Features (`features` prop, all default `false`)

| Flag               | Adds                                                   | Syntax / storage                                                 |
| ------------------ | ------------------------------------------------------ | ---------------------------------------------------------------- |
| `richPaste`        | HTML clipboard → Markdown (lists, tables, links, code) | none                                                             |
| `tables`           | Table toolbar, cell menu, sort rows, `/table`          | GFM tables                                                       |
| `imageSize`        | Image size menu                                        | `![alt\|small](url)` (`tiny`, `small`, `medium`, `large`, or px) |
| `embeds`           | Embed toolbar, iframe paste → embed                    | own line: `@[embed](url)` (allowlisted providers only)           |
| `linkPreview`      | Link hover card, "add details"                         | `:::link-details[url]` block (title, description, https image)   |
| `attachments`      | Attachments tab: list, rename, replace, remove         | needs `adapter`                                                  |
| `pasteImageUpload` | Pasted images are uploaded (data:) or imported (http)  | needs `adapter.upload` / `importUrl`                             |

All syntax is additive: text without it renders exactly as before.

## Props

```ts
value (bindable), id, name, label, placeholder, minHeight, required, disabled,
features?: Partial<EditorFeatures>
adapter?: EditorAttachmentAdapter       // storage; no adapter = no uploads
can?: (action: "upload"|"import"|"rename"|"replace"|"delete", asset?) => boolean  // default allow
render?: (md) => string | Promise<string> // preferred: the same function that publishes
sanitize?: (html) => string              // final HTML of Carta's built-in renderer (use sanitizePolicy)
embedProviders?: EmbedProvider[]         // default [youtubeEmbed]; build more with pathEmbed()
accept?: string[]                        // default png, jpeg, webp, gif (never SVG)
labels?: { write, preview, attachments, toolbar, suggestions }
mentions?: { trigger?: "@", search(q), insert(item), label(item) }   // see Mentions
toolbar?: { hide?: ToolbarButtonId[] }   // e.g. ["code", "strikethrough", "taskList"]
tabIndents = true                        // false: Tab moves focus (Escape then Tab always does)
ariaLabel, ariaLabelledby                // name for the textarea when `label` is not used
onNotice?: ({ kind, message }) => void   // toasts are the app's job
deferCleanup = true                      // queue deletes/renames until commitAttachmentChanges()
onblur, aria-describedby, aria-invalid, class
```

Methods (`bind:this`): `focus()`, `resize()`, `appendMarkdown(md)`,
`commitAttachmentChanges()` (after save), `discardPendingAttachmentChanges()` (on cancel),
`hasPendingAttachmentChanges()`.

With neither `render` nor `sanitize`, Preview shows escaped text. It never renders
unsanitized HTML.

## Mentions

```ts
import { foldAccents } from "@startdoing/markdown-editor"
const mentions = {
  trigger: "@", // default
  search: (q: string) => people.filter((p) => foldAccents(p.name).startsWith(foldAccents(q))),
  insert: (p) => `@${p.name} `, // text that replaces "@query"
  label: (p) => p.name, // shown in the popup
}
```

The trigger must start the text or follow whitespace (so `me@example.com` does not open it).
ArrowUp/ArrowDown move, Enter or Tab pick, Escape closes. Filtering is yours, so match
accents however your data needs; `foldAccents` is a small helper for that.

## Preview = published

Use one renderer with the same flags in the editor and on the page:

```ts
import { prepareMarkdown, finishHtml, sanitizePolicy } from "@startdoing/markdown-editor/render"
const p = prepareMarkdown(md, { features }) // strips link-details, marks sizes, tokenizes embeds
const html = finishHtml(yourRenderer(p.markdown), p)
const policy = sanitizePolicy({ features }) // { tags, attrs, afterSanitizeAttributes }
DOMPurify.addHook("afterSanitizeAttributes", policy.afterSanitizeAttributes)
DOMPurify.sanitize(html, { ADD_TAGS: policy.tags, ADD_ATTR: policy.attrs })
```

Sanitize policy (only what the enabled flags need):

- `iframe` only with `embeds` and an exact allowlisted `src`. Other attributes are dropped;
  `sandbox`, `referrerpolicy` and `loading=lazy` are forced. Raw `<iframe>` in Markdown is
  (if your renderer passes HTML through) gets the same check.
- `width` only on `img`, only with `imageSize`, integer 16–4000.
- `data-link-*` only on `a`, only with `linkPreview`; `data-link-image` must be https.

## Adapter (client storage contract)

```ts
interface EditorAttachmentAdapter {
  upload(file, { signal }): Promise<EditorAsset> // required
  importUrl?(url, { signal }): Promise<EditorAsset> // pasteImageUpload of http images
  resolve?(urls): Promise<Record<url, EditorAsset>> // attachments tab metadata
  rename?(asset, filename): Promise<EditorAsset> // copy; old one removed on commit
  remove?(asset): Promise<void>
  unfurl?(url): Promise<{ title?; description?; image? } | null> // linkPreview
}
type EditorAsset = { id; url; filename; mime?; size?; width?; height?; thumbnailUrl? }
```

`createFetchAdapter("/api/md-attachments")` implements it against the server handlers below:
multipart `POST` for upload, JSON `POST {action}` for import, resolve, rename, delete and
unfurl, and `GET` to list. Responses are `{ ok, data }`.

## Server handlers (S3 / R2 / Garage / MinIO)

```ts
import { createAttachmentHandlers } from "@startdoing/markdown-editor/server"
const { handle } = createAttachmentHandlers({
  storage, // { put, copy, delete, list(prefix), publicUrl(key) }
  prefix: "md", // keys: md/<userId>/<12-char id>/<safe-name>.<ext>
  maxBytes: 5 << 20, // default 5 MiB
  accept, // sniffed types; default png, jpeg, webp, gif
  policy, // optional (action, { userId, key?, request }) => boolean, default allow
})
// in a route: return handle(request, session?.userId ?? null)
```

`storage` can be any object with that shape. For S3-compatible buckets use the bundled
adapter (server only; keep keys out of client code):

```ts
import { createS3Storage } from "@startdoing/markdown-editor/server/s3"
const storage = createS3Storage({
  endpoint: "https://<account-id>.r2.cloudflarestorage.com", // or your S3/MinIO endpoint
  bucket: "my-bucket",
  accessKeyId,
  secretAccessKey, // from your secrets
  region: "auto", // R2; use the real region for AWS
  publicBaseUrl: "https://cdn.example.com",
})
```

The credentials need put, copy, delete and list (the Attachments tab lists files).

Built in, always on:

- No user → 401.
- **Ownership.** A user can only list, rename or delete keys under their own `prefix/<userId>/`.
  Keys are validated, `..` is rejected and the depth is fixed.
- Type comes from magic bytes, not the client MIME. SVG is never accepted. Size is capped
  and filenames are sanitized.
- Import and unfurl go through `safeFetch`:
  - http(s) on ports 80/443 only, no credentials in the URL.
  - Every resolved address is checked, so private, loopback, link-local, CGNAT, ULA,
    multicast and mapped ranges are blocked.
  - Every redirect hop is re-checked (max 3); 8 s timeout; byte cap.
  - Known limit: DNS rebinding between the check and the connect.

Not built in: rate limiting, quotas, CSRF/Origin checks. Add them in your route or in
`policy`.

## Permissions (optional, two layers, both default to allow)

- **Client `can(action, asset?)`** hides or disables UI: the paperclip, paste import,
  Rename/Replace buttons and delete. It is a UX hint only.
- **Server `policy(action, ctx)`** is the real gate. It runs after the ownership check.
  Return `false` → 403.

Apps without roles pass neither. Apps with roles (e.g. shared notes or team workspaces)
pass both, backed by the same rule.

## Theming

Set CSS variables on an ancestor or through `class`:

- `--md-surface`, `--md-text`, `--md-muted`, `--md-border`, `--md-accent`
- `--md-radius`, `--md-radius-sm`, `--md-space`, `--md-space-xs`
- `--md-shadow`, `--md-ease`, `--md-label-size`, `--md-label-spacing`

Carta's `--carta-*` variables are derived from these.

## Tests

`bun run test` (vitest + jsdom). It covers the table, image size, link
details, sort, paste and list helpers, the render pipeline, the sanitize policy, and the server
handlers (auth, ownership, limits, SSRF, policy) and the S3 adapter.

## License

MIT © Brian Cao
