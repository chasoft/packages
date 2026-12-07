// @vitest-environment node
import { describe, expect, it } from "vitest"
import {
  createAttachmentHandlers,
  isPrivateAddress,
  type ObjectStorage,
  type StoredObject,
  safeFetch,
} from "../src/server/index.js"

const PNG: Uint8Array<ArrayBuffer> = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
])

function memoryStorage() {
  const files = new Map<string, Uint8Array>()
  const storage: ObjectStorage = {
    async put(key, bytes) {
      files.set(key, bytes)
    },
    async copy(from, to) {
      const b = files.get(from)
      if (b) files.set(to, b)
    },
    async delete(key) {
      files.delete(key)
    },
    async list(prefix): Promise<StoredObject[]> {
      return [...files]
        .filter(([k]) => k.startsWith(prefix))
        .map(([key, b]) => ({ key, size: b.byteLength }))
    },
    publicUrl: (key) => `https://cdn.test/${key}`,
  }
  return { files, storage }
}

const post = (body: unknown) =>
  new Request("https://app.test/api/md", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

function upload(bytes: Uint8Array<ArrayBuffer>, name = "Ảnh cờ.png") {
  const form = new FormData()
  form.set("file", new File([bytes], name, { type: "image/png" }))
  return new Request("https://app.test/api/md", { method: "POST", body: form })
}

const publicLookup = async () => ["93.184.216.34"]

async function data(res: Response) {
  // biome-ignore lint/suspicious/noExplicitAny: loose test helper
  return ((await res.json()) as { data: any }).data
}

describe("attachment handlers", () => {
  it("rejects anonymous requests", async () => {
    const { storage } = memoryStorage()
    const res = await createAttachmentHandlers({ storage }).handle(upload(PNG), null)
    expect(res.status).toBe(401)
  })

  it("uploads under the user's root with a sniffed type and safe name", async () => {
    const { storage, files } = memoryStorage()
    const res = await createAttachmentHandlers({ storage }).handle(upload(PNG), "u1")
    expect(res.status).toBe(200)
    const asset = await data(res)
    expect(asset.id).toMatch(/^md\/u1\/[0-9a-f-]{12}\/Anh-co\.png$/)
    expect(asset.url).toBe(`https://cdn.test/${asset.id}`)
    expect(files.size).toBe(1)
  })

  it("enforces size and type limits", async () => {
    const { storage } = memoryStorage()
    const h = createAttachmentHandlers({ storage, maxBytes: 8 })
    expect((await h.handle(upload(PNG), "u1")).status).toBe(413)
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")
    const h2 = createAttachmentHandlers({ storage })
    expect((await h2.handle(upload(svg, "x.png"), "u1")).status).toBe(415)
  })

  it("only lets a user rename or delete their own files", async () => {
    const { storage, files } = memoryStorage()
    const h = createAttachmentHandlers({ storage })
    const mine = await data(await h.handle(upload(PNG), "u1"))
    expect((await h.handle(post({ action: "delete", id: mine.id }), "u2")).status).toBe(404)
    expect(
      (await h.handle(post({ action: "rename", id: mine.id, filename: "x" }), "u2")).status,
    ).toBe(404)
    expect(
      (await h.handle(post({ action: "delete", id: "md/u1/../u2/a/b.png" }), "u1")).status,
    ).toBe(404)
    const renamed = await data(
      await h.handle(post({ action: "rename", id: mine.id, filename: "Bàn cờ" }), "u1"),
    )
    expect(renamed.id).toMatch(/\/Ban-co\.png$/)
    expect(files.has(renamed.id)).toBe(true)
    expect((await h.handle(post({ action: "delete", id: mine.id }), "u1")).status).toBe(200)
    expect(files.has(mine.id)).toBe(false)
  })

  it("lists and resolves only the caller's files", async () => {
    const { storage } = memoryStorage()
    const h = createAttachmentHandlers({ storage })
    const a = await data(await h.handle(upload(PNG), "u1"))
    await h.handle(upload(PNG), "u2")
    const list = await data(await h.handle(new Request("https://app.test/api/md"), "u1"))
    expect(list.map((x: { id: string }) => x.id)).toEqual([a.id])
    const resolved = await data(
      await h.handle(
        post({ action: "resolve", urls: [a.url, "https://cdn.test/md/u2/x/y.png"] }),
        "u1",
      ),
    )
    expect(Object.keys(resolved)).toEqual([a.url])
  })

  it("applies the policy hook on top of ownership", async () => {
    const { storage } = memoryStorage()
    const h = createAttachmentHandlers({ storage, policy: (action) => action !== "delete" })
    const a = await data(await h.handle(upload(PNG), "u1"))
    expect((await h.handle(post({ action: "delete", id: a.id }), "u1")).status).toBe(403)
  })

  it("imports a public image URL", async () => {
    const { storage } = memoryStorage()
    const fetchImpl = (async () =>
      new Response(PNG, { headers: { "content-type": "image/png" } })) as unknown as typeof fetch
    const h = createAttachmentHandlers({ storage, lookup: publicLookup, fetchImpl })
    const res = await h.handle(
      post({ action: "import", url: "https://images.example.com/a/board.png" }),
      "u1",
    )
    expect(res.status).toBe(200)
    expect((await data(res)).filename).toBe("board.png")
  })

  it("blocks private network addresses on import", async () => {
    const { storage } = memoryStorage()
    let fetched = false
    const fetchImpl = (async () => {
      fetched = true
      return new Response(PNG)
    }) as unknown as typeof fetch
    for (const [host, addrs] of [
      ["internal.example", ["10.0.0.5"]],
      ["meta.example", ["169.254.169.254"]],
      ["v6.example", ["::1"]],
      ["mixed.example", ["93.184.216.34", "192.168.1.1"]],
    ] as const) {
      const h = createAttachmentHandlers({ storage, lookup: async () => [...addrs], fetchImpl })
      const res = await h.handle(post({ action: "import", url: `https://${host}/a.png` }), "u1")
      expect(res.status, host).toBe(400)
    }
    const h = createAttachmentHandlers({ storage, fetchImpl })
    expect(
      (await h.handle(post({ action: "import", url: "http://127.0.0.1/a.png" }), "u1")).status,
    ).toBe(400)
    expect(
      (await h.handle(post({ action: "import", url: "file:///etc/passwd" }), "u1")).status,
    ).toBe(400)
    expect(fetched).toBe(false)
  })

  it("unfurls title, description and https image", async () => {
    const { storage } = memoryStorage()
    const html = `<html><head><meta property="og:title" content="Ván cờ"><meta name="description" content="Hay"><meta property="og:image" content="https://e.com/og.png"></head></html>`
    const fetchImpl = (async () =>
      new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8" },
      })) as unknown as typeof fetch
    const h = createAttachmentHandlers({ storage, lookup: publicLookup, fetchImpl })
    const res = await data(await h.handle(post({ action: "unfurl", url: "https://e.com/p" }), "u1"))
    expect(res.title).toBe("Ván cờ")
    expect(res.image).toBe("https://e.com/og.png")
  })
})

describe("safeFetch", () => {
  it("re-checks every redirect hop", async () => {
    const fetchImpl = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://localhost/x" },
      })) as unknown as typeof fetch
    const lookup = async (host: string) => (host === "e.com" ? ["93.184.216.34"] : ["127.0.0.1"])
    await expect(
      safeFetch("https://e.com/a", { maxBytes: 100, lookup, fetchImpl }),
    ).rejects.toMatchObject({
      code: "blocked_address",
    })
  })

  it("classifies private ranges", () => {
    for (const ip of [
      "10.1.1.1",
      "172.16.0.1",
      "192.168.0.1",
      "127.0.0.1",
      "100.64.0.1",
      "0.0.0.0",
      "fc00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true)
    }
    for (const ip of ["93.184.216.34", "2606:4700::1111"])
      expect(isPrivateAddress(ip), ip).toBe(false)
  })
})
