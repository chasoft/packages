import { describe, expect, it } from "vitest"
import { createS3Storage } from "../src/server/s3"

function setup(responses: Array<Response | (() => Response)>) {
  const calls: Request[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(input instanceof Request ? input : new Request(input, init))
    const next = responses.shift()
    if (!next) throw new Error("unexpected request")
    return typeof next === "function" ? next() : next
  }) as typeof fetch
  const storage = createS3Storage({
    endpoint: "https://s3.example.test/",
    bucket: "media",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secret",
    publicBaseUrl: "https://cdn.example.test/",
    fetch: fetchImpl,
  })
  return { storage, calls }
}

describe("createS3Storage", () => {
  it("signs a PUT with the content type and encodes the key", async () => {
    const { storage, calls } = setup([new Response(null, { status: 200 })])
    await storage.put("md/u1/a b/x.png", new Uint8Array([1, 2]), "image/png")
    const req = calls[0]
    expect(req?.method).toBe("PUT")
    expect(req?.url).toBe("https://s3.example.test/media/md/u1/a%20b/x.png")
    expect(req?.headers.get("content-type")).toBe("image/png")
    expect(req?.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//)
  })

  it("copies with x-amz-copy-source and deletes", async () => {
    const { storage, calls } = setup([new Response(null), new Response(null)])
    await storage.copy("md/u1/1/a.png", "md/u1/2/b.png")
    await storage.delete("md/u1/1/a.png")
    expect(calls[0]?.headers.get("x-amz-copy-source")).toBe("/media/md/u1/1/a.png")
    expect(calls[1]?.method).toBe("DELETE")
  })

  it("lists across pages", async () => {
    const page1 = `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;2</NextContinuationToken><Contents><Key>md/u1/1/a.png</Key><Size>10</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents></ListBucketResult>`
    const page2 = `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>md/u1/2/b.png</Key><Size>20</Size></Contents></ListBucketResult>`
    const { storage, calls } = setup([new Response(page1), new Response(page2)])
    const items = await storage.list("md/u1/")
    expect(items.map((i) => [i.key, i.size])).toEqual([
      ["md/u1/1/a.png", 10],
      ["md/u1/2/b.png", 20],
    ])
    expect(items[0]?.lastModified?.toISOString()).toBe("2026-01-01T00:00:00.000Z")
    expect(new URL(calls[1]?.url ?? "").searchParams.get("continuation-token")).toBe("t&2")
  })

  it("throws on a failed request and builds public URLs", async () => {
    const { storage } = setup([new Response("no", { status: 403 })])
    await expect(storage.delete("k")).rejects.toThrow("S3 delete failed: 403")
    expect(storage.publicUrl("md/u1/1/a b.png")).toBe("https://cdn.example.test/md/u1/1/a%20b.png")
  })
})
