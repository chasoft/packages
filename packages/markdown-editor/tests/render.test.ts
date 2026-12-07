import DOMPurify from "isomorphic-dompurify"
import { describe, expect, it } from "vitest"
import {
  type EditorFeatureFlags,
  finishHtml,
  markImageSizes,
  pathEmbed,
  prepareMarkdown,
  resolveEmbed,
  sanitizePolicy,
} from "../src/render.js"

function sanitize(html: string, features: EditorFeatureFlags) {
  const policy = sanitizePolicy({ features })
  DOMPurify.addHook("afterSanitizeAttributes", policy.afterSanitizeAttributes)
  try {
    return DOMPurify.sanitize(html, { ADD_TAGS: [...policy.tags], ADD_ATTR: [...policy.attrs] })
  } finally {
    DOMPurify.removeHook("afterSanitizeAttributes")
  }
}

describe("render pipeline", () => {
  it("is a no-op with every feature off (basic)", () => {
    const src =
      "![a|small](u)\n\n@[embed](https://youtu.be/dQw4w9WgXcQ)\n\n:::link-details[https://e.com]\ntitle: x\n:::"
    const prepared = prepareMarkdown(src, {})
    expect(prepared.markdown).toBe(src)
    expect(finishHtml("<p>x</p>", prepared)).toBe("<p>x</p>")
  })

  it("marks image sizes outside code only", () => {
    expect(markImageSizes("![a|small](u) `![b|small](u)`")).toBe(
      "![a\u2063small](u) `![b|small](u)`",
    )
    expect(markImageSizes("```\n![a|small](u)\n```")).toBe("```\n![a|small](u)\n```")
    expect(markImageSizes("![a|notasize](u)")).toBe("![a|notasize](u)")
  })

  it("leaves embed lines inside code fences alone", () => {
    const p = prepareMarkdown("```\n@[embed](https://youtu.be/dQw4w9WgXcQ)\n```", {
      features: { embeds: true },
    })
    expect(p.embeds.length).toBe(0)
  })

  it("resolves custom path embeds", () => {
    const game = pathEmbed({
      provider: "game",
      hosts: ["share.example.com"],
      path: /^\/game\/([A-Za-z0-9_-]+)$/,
      embedUrl: (id) => `https://share.example.com/embed/game/${id}`,
    })
    expect(resolveEmbed("https://share.example.com/game/abc", [game])?.embedUrl).toBe(
      "https://share.example.com/embed/game/abc",
    )
    expect(resolveEmbed("https://share.example.com.evil.com/game/abc", [game])).toBeNull()
  })
})

describe("sanitizePolicy", () => {
  const yt =
    '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" onload="x()" srcdoc="x"></iframe>'

  it("drops iframes unless embeds are on and the src is allowlisted", () => {
    expect(sanitize(yt, {})).not.toContain("<iframe")
    const on = sanitize(yt, { embeds: true })
    expect(on).toContain("<iframe")
    expect(on).toContain("sandbox=")
    expect(on).not.toContain("onload")
    expect(on).not.toContain("srcdoc")
    expect(
      sanitize('<iframe src="https://evil.com/embed/x"></iframe>', { embeds: true }),
    ).not.toContain("<iframe")
  })

  it("allows width only on images, only with imageSize, within bounds", () => {
    expect(sanitize('<img src="https://e.com/a.png" width="240">', { imageSize: true })).toContain(
      'width="240"',
    )
    expect(sanitize('<img src="https://e.com/a.png" width="240">', {})).not.toContain("width")
    expect(
      sanitize('<img src="https://e.com/a.png" width="99999">', { imageSize: true }),
    ).not.toContain("width")
    expect(sanitize('<table width="900"></table>', { imageSize: true })).not.toContain("width")
  })

  it("allows data-link-* only on links with linkPreview", () => {
    const a =
      '<a href="https://e.com" data-link-title="T" data-link-image="javascript:alert(1)">e</a>'
    const out = sanitize(a, { linkPreview: true })
    expect(out).toContain('data-link-title="T"')
    expect(out).not.toContain("data-link-image")
    expect(sanitize(a, {})).not.toContain("data-link-title")
    expect(sanitize('<p data-link-title="T">x</p>', { linkPreview: true })).not.toContain(
      "data-link",
    )
  })
})
