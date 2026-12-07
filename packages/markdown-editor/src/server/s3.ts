/**
 * S3-compatible `ObjectStorage` (AWS S3, Cloudflare R2, MinIO, Garage) for
 * `createAttachmentHandlers`. Server-only: it needs secret keys. Requests are signed
 * with `aws4fetch` (an optional peer dependency; install it to use this entry).
 */
import { AwsClient } from "aws4fetch"
import type { ObjectStorage, StoredObject } from "./handlers.js"

export interface S3StorageOptions {
  /** API endpoint without the bucket, e.g. `https://<account>.r2.cloudflarestorage.com`. */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** Signing region. Default "auto" (R2); use the real region for AWS S3. */
  region?: string
  /** Public base URL that serves objects (CDN or public bucket domain). */
  publicBaseUrl: string
  /** Custom fetch (tests, proxies). */
  fetch?: typeof fetch
}

function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/")
}

function xmlValues(xml: string, tag: string): string[] {
  const out: string[] = []
  for (const m of xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))) {
    out.push(
      (m[1] ?? "")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&apos;", "'")
        .replaceAll("&amp;", "&"),
    )
  }
  return out
}

export function createS3Storage(options: S3StorageOptions): ObjectStorage {
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    region: options.region ?? "auto",
    service: "s3",
  })
  const doFetch = options.fetch ?? fetch
  const base = `${options.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(options.bucket)}`
  const publicBase = options.publicBaseUrl.replace(/\/+$/, "")

  async function send(url: string, init: RequestInit, op: string): Promise<Response> {
    const signed = await client.sign(url, init)
    const res = await doFetch(signed)
    if (!res.ok) throw new Error(`S3 ${op} failed: ${res.status}`)
    return res
  }

  return {
    async put(key, bytes, contentType) {
      await send(
        `${base}/${encodeKey(key)}`,
        { method: "PUT", body: bytes as BodyInit, headers: { "content-type": contentType } },
        "put",
      )
    },
    async copy(fromKey, toKey) {
      await send(
        `${base}/${encodeKey(toKey)}`,
        {
          method: "PUT",
          headers: {
            "x-amz-copy-source": `/${encodeURIComponent(options.bucket)}/${encodeKey(fromKey)}`,
          },
        },
        "copy",
      )
    },
    async delete(key) {
      await send(`${base}/${encodeKey(key)}`, { method: "DELETE" }, "delete")
    },
    async list(prefix) {
      const objects: StoredObject[] = []
      let token: string | undefined
      for (let page = 0; page < 100; page++) {
        const params = new URLSearchParams({ "list-type": "2", prefix })
        if (token) params.set("continuation-token", token)
        const res = await send(`${base}?${params}`, { method: "GET" }, "list")
        const xml = await res.text()
        for (const block of xmlValues(xml, "Contents")) {
          const key = xmlValues(block, "Key")[0]
          if (!key) continue
          const modified = xmlValues(block, "LastModified")[0]
          objects.push({
            key,
            size: Number(xmlValues(block, "Size")[0] ?? 0),
            lastModified: modified ? new Date(modified) : null,
          })
        }
        if (xmlValues(xml, "IsTruncated")[0] !== "true") break
        token = xmlValues(xml, "NextContinuationToken")[0]
        if (!token) break
      }
      return objects
    },
    publicUrl(key) {
      return `${publicBase}/${encodeKey(key)}`
    },
  }
}
