/**
 * App-agnostic attachment API for the editor. Mount `handle(request, userId)` on one
 * route (e.g. POST/GET /api/md-attachments). Every action needs a signed-in user;
 * files live under `<prefix>/<userId>/…` so a user can only touch their own objects
 * (ownership by key prefix — no database needed). An optional `policy` hook adds
 * app-specific permissions on top; it defaults to allow.
 */
import { type HostLookup, SafeFetchError, safeFetch } from "./safe-fetch.js"
import { type UnfurlResult, unfurlHtml } from "./unfurl.js"

export interface StoredObject {
  key: string
  size: number
  lastModified?: Date | null
}

/** S3-compatible storage (R2, Garage, MinIO, S3) behind a tiny interface. */
export interface ObjectStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  copy(fromKey: string, toKey: string): Promise<void>
  delete(key: string): Promise<void>
  list(prefix: string): Promise<StoredObject[]>
  /** Public URL served for a key (CDN / public bucket domain). */
  publicUrl(key: string): string
}

export type AttachmentServerAction =
  | "list"
  | "resolve"
  | "upload"
  | "import"
  | "rename"
  | "delete"
  | "unfurl"

export type AttachmentPolicy = (
  action: AttachmentServerAction,
  context: { userId: string; key?: string; request: Request },
) => boolean | Promise<boolean>

export interface AttachmentServerOptions {
  storage: ObjectStorage
  /** Key prefix for editor files. Default "md". */
  prefix?: string
  /** Max upload / import size in bytes. Default 5 MiB. */
  maxBytes?: number
  /** Allowed sniffed image types. Default png, jpeg, webp, gif. */
  accept?: readonly string[]
  /** Extra permission check on top of ownership; default allows. */
  policy?: AttachmentPolicy
  /** Test seams. */
  lookup?: HostLookup
  fetchImpl?: typeof fetch
}

export interface ServerAsset {
  id: string
  url: string
  filename: string
  mime: string
  size: number
}

const DEFAULT_ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/gif"]
const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
}

/** Detect the real image type from magic bytes; never trust the client's MIME. */
export function sniffImageType(bytes: Uint8Array): string | null {
  const b = bytes
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return "image/png"
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg"
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38)
    return "image/gif"
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp"
  return null
}

/** Safe single path segment: letters, digits, dot, dash, underscore; keeps the extension. */
export function safeFilename(raw: string, mime: string): string {
  const ext = EXT_BY_MIME[mime] ?? "bin"
  const base = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80)
  return `${base || "image"}.${ext}`
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })
}
const ok = (data: unknown) => json(200, { ok: true, data })
const fail = (status: number, error: string) => json(status, { ok: false, error })

export function createAttachmentHandlers(options: AttachmentServerOptions) {
  const prefix = (options.prefix ?? "md").replace(/\/+$/, "")
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024
  const accept = new Set(options.accept ?? DEFAULT_ACCEPT)
  const policy: AttachmentPolicy = options.policy ?? (() => true)
  const { storage } = options

  const userRoot = (userId: string) => `${prefix}/${userId.replace(/[^A-Za-z0-9_-]/g, "_")}/`
  const owns = (userId: string, key: unknown): key is string =>
    typeof key === "string" &&
    key.startsWith(userRoot(userId)) &&
    /^[A-Za-z0-9._/-]+$/.test(key) &&
    !key.includes("..") &&
    key.slice(userRoot(userId).length).split("/").length === 2

  function toAsset(key: string, size: number): ServerAsset {
    const filename = key.split("/").pop() ?? "file"
    const ext = filename.split(".").pop()?.toLowerCase() ?? ""
    const mime =
      Object.entries(EXT_BY_MIME).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream"
    return { id: key, url: storage.publicUrl(key), filename, mime, size }
  }

  async function store(
    userId: string,
    bytes: Uint8Array,
    name: string,
  ): Promise<ServerAsset | Response> {
    if (bytes.byteLength === 0) return fail(400, "empty_file")
    if (bytes.byteLength > maxBytes) return fail(413, "too_large")
    const mime = sniffImageType(bytes)
    if (!mime || !accept.has(mime)) return fail(415, "unsupported_type")
    const key = `${userRoot(userId)}${crypto.randomUUID().slice(0, 12)}/${safeFilename(name, mime)}`
    await storage.put(key, bytes, mime)
    return toAsset(key, bytes.byteLength)
  }

  async function handle(request: Request, userId: string | null | undefined): Promise<Response> {
    if (!userId) return fail(401, "unauthorized")
    const allowed = async (action: AttachmentServerAction, key?: string) =>
      policy(action, { userId, key, request })
    try {
      if (request.method === "GET") {
        if (!(await allowed("list"))) return fail(403, "forbidden")
        const objects = await storage.list(userRoot(userId))
        return ok(objects.map((o) => toAsset(o.key, o.size)))
      }
      if (request.method !== "POST") return fail(405, "method_not_allowed")

      const type = request.headers.get("content-type") ?? ""
      if (type.startsWith("multipart/form-data")) {
        const declared = Number(request.headers.get("content-length") ?? "0")
        if (declared > maxBytes + 64 * 1024) return fail(413, "too_large")
        if (!(await allowed("upload"))) return fail(403, "forbidden")
        const form = await request.formData().catch(() => null)
        const file = form?.get("file")
        if (!(file instanceof File)) return fail(400, "file_required")
        if (file.size > maxBytes) return fail(413, "too_large")
        const result = await store(userId, new Uint8Array(await file.arrayBuffer()), file.name)
        return result instanceof Response ? result : ok(result)
      }

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      const action = body?.action
      if (action === "resolve") {
        if (!(await allowed("resolve"))) return fail(403, "forbidden")
        const urls = Array.isArray(body?.urls)
          ? body.urls.filter((u): u is string => typeof u === "string").slice(0, 200)
          : []
        const root = storage.publicUrl(userRoot(userId))
        const mine = urls.filter((u) => u.startsWith(root))
        if (mine.length === 0) return ok({})
        const byUrl = new Map(
          (await storage.list(userRoot(userId))).map((o) => [storage.publicUrl(o.key), o]),
        )
        const out: Record<string, ServerAsset> = {}
        for (const url of mine) {
          const o = byUrl.get(url)
          if (o) out[url] = toAsset(o.key, o.size)
        }
        return ok(out)
      }
      if (action === "import") {
        if (!(await allowed("import"))) return fail(403, "forbidden")
        if (typeof body?.url !== "string") return fail(400, "url_required")
        const fetched = await safeFetch(body.url, {
          maxBytes,
          acceptType: (t) => t.startsWith("image/") || t === "application/octet-stream" || t === "",
          lookup: options.lookup,
          fetchImpl: options.fetchImpl,
        })
        const name =
          decodeURIComponent(new URL(fetched.url).pathname.split("/").pop() ?? "") || "image"
        const result = await store(userId, fetched.bytes, name)
        return result instanceof Response ? result : ok(result)
      }
      if (action === "rename") {
        const key = body?.id
        if (!owns(userId, key)) return fail(404, "not_found")
        if (!(await allowed("rename", key))) return fail(403, "forbidden")
        const current = toAsset(key, 0)
        const filename = safeFilename(String(body?.filename ?? ""), current.mime)
        const nextKey = `${key.slice(0, key.lastIndexOf("/") + 1)}${filename}`
        if (nextKey !== key) await storage.copy(key, nextKey)
        return ok(toAsset(nextKey, 0))
      }
      if (action === "delete") {
        const key = body?.id
        if (!owns(userId, key)) return fail(404, "not_found")
        if (!(await allowed("delete", key))) return fail(403, "forbidden")
        await storage.delete(key)
        return ok({ deleted: true })
      }
      if (action === "unfurl") {
        if (!(await allowed("unfurl"))) return fail(403, "forbidden")
        if (typeof body?.url !== "string") return fail(400, "url_required")
        const page = await safeFetch(body.url, {
          maxBytes: 512 * 1024,
          acceptType: (t) => t === "text/html" || t === "application/xhtml+xml",
          lookup: options.lookup,
          fetchImpl: options.fetchImpl,
        })
        const result: UnfurlResult = unfurlHtml(new TextDecoder().decode(page.bytes), page.url)
        return ok(result)
      }
      return fail(400, "unknown_action")
    } catch (error) {
      if (error instanceof SafeFetchError) {
        return fail(
          error.code === "blocked_address" || error.code === "invalid_url" ? 400 : 422,
          error.code,
        )
      }
      return fail(500, "internal_error")
    }
  }

  return { handle, userRoot }
}
