import { describe, expect, test } from "vitest"
import {
  classifyAttachmentCategory,
  extractAttachmentRefs,
  extractFileExtension,
  formatAttachmentBytes,
  formatAttachmentExtLabel,
  removeAttachmentRefFromMarkdown,
  renameAttachmentRefInMarkdown,
  replaceAttachmentRefInMarkdown,
  stripMarkdownForPreview,
  suggestRenamedFilename,
} from "../src/core/attachment-refs.js"

describe("notes attachment helpers", () => {
  test("extractFileExtension and formatAttachmentExtLabel handle URLs with query strings", () => {
    expect(extractFileExtension("https://cdn.example.com/media/photo.png?width=400")).toBe("png")
    expect(extractFileExtension("document.PDF")).toBe("pdf")
    expect(formatAttachmentExtLabel("vector.svg", "image/svg+xml")).toBe("SVG")
    expect(formatAttachmentExtLabel("noext", "audio/mpeg")).toBe("MPEG")
  })

  test("classifyAttachmentCategory separates media, audio, and documents", () => {
    expect(classifyAttachmentCategory("shot.png", "image/png")).toBe("media")
    expect(classifyAttachmentCategory("clip.mp4", "video/mp4")).toBe("media")
    expect(classifyAttachmentCategory("voice.mp3", "audio/mpeg")).toBe("audio")
    expect(classifyAttachmentCategory("spec.pdf", "application/pdf")).toBe("documents")
    expect(classifyAttachmentCategory("notes.webp")).toBe("media")
    expect(classifyAttachmentCategory("podcast.m4a")).toBe("audio")
  })

  test("extractAttachmentRefs extracts markdown images and attachment files while ignoring web URLs and code blocks", () => {
    const content = [
      "Check this website [GitHub](https://github.com/RivoLink/leaf)",
      "![screenshot](https://assets.example.com/media/123/image.png)",
      "Download [report](https://assets.example.com/files/q4-report.pdf)",
      "```md",
      "![ignored](https://example.com/inside-code.png)",
      "```",
    ].join("\n")

    const refs = extractAttachmentRefs(content)

    expect(refs).toEqual([
      {
        url: "https://assets.example.com/media/123/image.png",
        filename: "screenshot",
        mime: undefined,
      },
      {
        url: "https://assets.example.com/files/q4-report.pdf",
        filename: "report",
        mime: undefined,
      },
    ])
  })

  test("extractAttachmentRefs ignores images inside :::link-details blocks", () => {
    const content = [
      "Read [Post](https://example.com/post)",
      ":::link-details[https://example.com/post]",
      "title: Post Title",
      "image: https://assets.example.com/media/og-thumb.webp",
      ":::",
      "![real](https://assets.example.com/media/real-shot.png)",
    ].join("\n")

    const refs = extractAttachmentRefs(content)
    expect(refs).toEqual([
      {
        url: "https://assets.example.com/media/real-shot.png",
        filename: "real",
        mime: undefined,
      },
    ])
  })

  test("stripMarkdownForPreview cleans markdown formatting and :::link-details blocks for calendar cells", () => {
    const md = [
      "## Meeting",
      "- [ ] buy sugar",
      "Check [link](https://example.com) ![img](a.png)",
      ":::link-details[https://example.com]",
      "title: Example Site",
      "description: Hidden preview description",
      ":::",
    ].join("\n")
    expect(stripMarkdownForPreview(md)).toBe("Meeting buy sugar Check link [img]")
  })

  test("suggestRenamedFilename preserves extension when omitted", () => {
    expect(suggestRenamedFilename("clipboard-image.png", "architecture")).toBe("architecture.png")
    expect(suggestRenamedFilename("clipboard-image.png", "architecture.webp")).toBe(
      "architecture.webp",
    )
    expect(suggestRenamedFilename("photo.jpg", "dir/new-shot")).toBe("new-shot.jpg")
    expect(suggestRenamedFilename("photo.jpg", "   ")).toBe("photo.jpg")
  })

  test("formatAttachmentBytes formats B, KB, and MB cleanly", () => {
    expect(formatAttachmentBytes(512)).toBe("512 B")
    expect(formatAttachmentBytes(2457)).toBe("2.4 KB")
    expect(formatAttachmentBytes(250 * 1024)).toBe("250 KB")
    expect(formatAttachmentBytes(2.5 * 1024 * 1024)).toBe("2.5 MB")
  })

  test("removeAttachmentRefFromMarkdown removes images, links, and HTML media while preserving code blocks", () => {
    const url = "https://assets.example.com/media/123-clipboard-image.png"
    const md = [
      "Intro paragraph",
      "",
      `![clipboard-image.png](${url})`,
      "",
      `See [download](${url}) or <img src="${url}" alt="pic" />`,
      "",
      "```md",
      `![keep-in-code](${url})`,
      "```",
      "",
      "Outro",
    ].join("\n")

    const result = removeAttachmentRefFromMarkdown(md, url)
    expect(result).toBe(
      [
        "Intro paragraph",
        "",
        "See or",
        "",
        "```md",
        `![keep-in-code](${url})`,
        "```",
        "",
        "Outro",
      ].join("\n"),
    )
  })

  test("removeAttachmentRefFromMarkdown cleans up lone image note to empty string", () => {
    const url = "https://assets.example.com/media/123-shot.png"
    expect(removeAttachmentRefFromMarkdown(`![shot.png](${url})\n`, url)).toBe("")
  })

  test("renameAttachmentRefInMarkdown updates alt/label and URL outside code blocks", () => {
    const oldUrl = "https://assets.example.com/media/123-old.png"
    const newUrl = "https://assets.example.com/media/123-new_name.png"
    const md = [
      `![old.png](${oldUrl})`,
      `[old.png](${oldUrl} "title")`,
      `<img src="${oldUrl}" alt="old.png" />`,
      "```md",
      `![old.png](${oldUrl})`,
      "```",
    ].join("\n")

    const result = renameAttachmentRefInMarkdown(md, oldUrl, newUrl, "new_name.png")
    expect(result).toBe(
      [
        `![new_name.png](${newUrl})`,
        `[new_name.png](${newUrl} "title")`,
        `<img src="${newUrl}" alt="new_name.png" />`,
        "```md",
        `![old.png](${oldUrl})`,
        "```",
      ].join("\n"),
    )
  })

  test("replaceAttachmentRefInMarkdown swaps URL and filename", () => {
    const oldUrl = "https://assets.example.com/media/111-a.png"
    const newUrl = "https://assets.example.com/media/222-b.webp"
    const md = `Look:\n\n![a.png](${oldUrl})\n`
    expect(replaceAttachmentRefInMarkdown(md, oldUrl, newUrl, "b.webp")).toBe(
      `Look:\n\n![b.webp](${newUrl})\n`,
    )
  })

  test("rename and replace preserve image size config in alt text", () => {
    const oldUrl = "https://assets.example.com/media/123-old.png"
    const newUrl = "https://assets.example.com/media/123-renamed.png"
    const md = [
      `![old.png|small](${oldUrl})`,
      `![|240](${oldUrl})`,
      `![old.png\\|medium](${oldUrl} "cap")`,
    ].join("\n")

    expect(renameAttachmentRefInMarkdown(md, oldUrl, newUrl, "renamed.png")).toBe(
      [
        `![renamed.png|small](${newUrl})`,
        `![renamed.png|240](${newUrl})`,
        `![renamed.png|medium](${newUrl} "cap")`,
      ].join("\n"),
    )

    expect(replaceAttachmentRefInMarkdown(md, oldUrl, newUrl, "replaced.webp")).toBe(
      [
        `![replaced.webp|small](${newUrl})`,
        `![replaced.webp|240](${newUrl})`,
        `![replaced.webp|medium](${newUrl} "cap")`,
      ].join("\n"),
    )
  })
})
