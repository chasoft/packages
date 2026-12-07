import { describe, expect, test } from "vitest"
import {
  applyImageSizesToHtml,
  escapeImageSizePipes,
  findMarkdownImagesInText,
  parseImageAlt,
  setImageSizeInText,
} from "../src/core/image-size.js"

describe("imageSize", () => {
  test("parses presets and free widths", () => {
    expect(parseImageAlt("cat|small")).toEqual({ alt: "cat", size: "small", width: 240 })
    expect(parseImageAlt("cat\\|small")).toEqual({ alt: "cat", size: "small", width: 240 })
    expect(parseImageAlt("|350")).toEqual({ alt: "", size: "350", width: 350 })
    expect(parseImageAlt("a|b")).toEqual({ alt: "a|b", size: null, width: null })
  })

  test("finds images and skips fenced code", () => {
    const md = "![a|tiny](u.png)\n```\n![b](x.png)\n```\n![c](v.png)"
    const found = findMarkdownImagesInText(md)
    expect(found.map((i) => i.alt)).toEqual(["a", "c"])
    expect(found[0]?.size).toBe("tiny")
  })

  test("sets and clears size", () => {
    const md = "x ![cat](u.png) y"
    const [img] = findMarkdownImagesInText(md)
    if (!img) throw new Error("no image")
    const sized = setImageSizeInText(md, img, "medium")
    expect(sized).toBe("x ![cat|medium](u.png) y")
    const [again] = findMarkdownImagesInText(sized)
    if (!again) throw new Error("no image")
    expect(setImageSizeInText(sized, again, null)).toBe(md)
  })

  test("applies width to rendered html", () => {
    const html = applyImageSizesToHtml('<p><img src="u.png" alt="cat|large"></p>')
    expect(html).toContain('alt="cat"')
    expect(html).toContain('width="720"')
    expect(html).not.toContain("style=")
    expect(applyImageSizesToHtml('<img src="u" alt="plain">')).toBe('<img src="u" alt="plain">')
  })

  test("escapes image size pipes outside code blocks and inline code", () => {
    const md = [
      "| a | b |",
      "|---|---|",
      "| ![x|small](u.png) | ![|300](v.png) |",
      "inline `![c|medium](w.png)` and already escaped ![d\\|tiny](y.png)",
      "```",
      "![e|large](z.png)",
      "```",
    ].join("\n")

    expect(escapeImageSizePipes(md)).toBe(
      [
        "| a | b |",
        "|---|---|",
        "| ![x\\|small](u.png) | ![\\|300](v.png) |",
        "inline `![c|medium](w.png)` and already escaped ![d\\|tiny](y.png)",
        "```",
        "![e|large](z.png)",
        "```",
      ].join("\n"),
    )
  })
})
