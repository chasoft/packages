import { describe, expect, test } from "vitest"
import {
  enrichRenderedLinksHtml,
  findMarkdownLinksInText,
  formatLinkDetailsBlock,
  hasLinkDetailsForLink,
  parseAndStripLinkDetails,
  upsertLinkDetailsBlock,
} from "../src/core/link-details.js"

describe("linkDetails markdown helpers", () => {
  test("parseAndStripLinkDetails extracts metadata and strips blocks outside code fences", () => {
    const md = [
      "Check [Example](https://example.com) for info.",
      ":::link-details[https://example.com]",
      "title: Example Domain",
      "description: Illustrative examples in documents.",
      "image: https://cdn.example.com/media/123-og.webp",
      ":::",
      "",
      "```md",
      ":::link-details[https://ignored.example]",
      "title: Should remain verbatim",
      ":::",
      "```",
    ].join("\n")

    const parsed = parseAndStripLinkDetails(md)
    expect(parsed.detailsList).toEqual([
      {
        url: "https://example.com",
        title: "Example Domain",
        description: "Illustrative examples in documents.",
        image: "https://cdn.example.com/media/123-og.webp",
      },
    ])
    expect(parsed.cleanedMarkdown).toBe(
      [
        "Check [Example](https://example.com) for info.",
        "",
        "```md",
        ":::link-details[https://ignored.example]",
        "title: Should remain verbatim",
        ":::",
        "```",
      ].join("\n"),
    )
  })

  test("parseAndStripLinkDetails ignores unclosed blocks and unsafe image protocols", () => {
    const md = [
      "Draft [Link](https://example.com)",
      ":::link-details[https://example.com]",
      "title: Still typing...",
    ].join("\n")

    const unclosed = parseAndStripLinkDetails(md)
    expect(unclosed.detailsList).toEqual([])
    expect(unclosed.cleanedMarkdown).toBe(md)

    const unsafe = [
      ":::link-details[https://example.com]",
      "title: Safe Title",
      "image: javascript:alert(1)",
      ":::",
    ].join("\n")
    const parsedUnsafe = parseAndStripLinkDetails(unsafe)
    expect(parsedUnsafe.detailsList).toEqual([
      {
        url: "https://example.com",
        title: "Safe Title",
        description: null,
        image: null,
      },
    ])
  })

  test("findMarkdownLinksInText finds markdown, autolink, and bare URLs while skipping code, images, embeds, and details blocks", () => {
    const md = [
      "Read [Docs](https://docs.example.com/guide?x=1) and https://bare.example.com/path_(1).",
      "Autolink <https://auto.example.com>.",
      "![pic](https://cdn.example.com/pic.png)",
      "@[embed](https://youtube.com/watch?v=123)",
      "`https://inline-code.example.com`",
      "```",
      "https://fenced.example.com",
      "```",
      ":::link-details[https://docs.example.com/guide?x=1]",
      "title: Docs",
      "image: https://cdn.example.com/media/thumb.webp",
      ":::",
    ].join("\n")

    const links = findMarkdownLinksInText(md)
    expect(links.map((l) => ({ url: l.url, label: l.label }))).toEqual([
      { url: "https://docs.example.com/guide?x=1", label: "Docs" },
      { url: "https://bare.example.com/path_(1)", label: "https://bare.example.com/path_(1)" },
      { url: "https://auto.example.com", label: "https://auto.example.com" },
    ])
  })

  test("upsertLinkDetailsBlock inserts and updates cleanly inside lists and multi-link lines", () => {
    const initial = "- Check [One](https://one.example) and [Two](https://two.example)\n- Next item"
    const [firstLink, secondLink] = findMarkdownLinksInText(initial)
    expect(firstLink).toBeDefined()
    expect(secondLink).toBeDefined()
    if (!firstLink || !secondLink) return

    const withOne = upsertLinkDetailsBlock(initial, firstLink, {
      url: "https://one.example",
      title: "One Title",
      description: "First desc",
      image: null,
    })

    expect(withOne).toBe(
      [
        "- Check [One](https://one.example) and [Two](https://two.example)",
        "  :::link-details[https://one.example]",
        "  title: One Title",
        "  description: First desc",
        "  :::",
        "- Next item",
      ].join("\n"),
    )

    const [firstLink2, secondLink2] = findMarkdownLinksInText(withOne)
    expect(firstLink2).toBeDefined()
    expect(secondLink2).toBeDefined()
    if (!firstLink2 || !secondLink2) return

    expect(hasLinkDetailsForLink(withOne, firstLink2)).toBe(true)
    expect(hasLinkDetailsForLink(withOne, secondLink2)).toBe(false)

    const withTwo = upsertLinkDetailsBlock(withOne, secondLink2, {
      url: "https://two.example",
      title: "Two Title",
      description: null,
      image: "/media/two.webp",
    })

    expect(withTwo).toBe(
      [
        "- Check [One](https://one.example) and [Two](https://two.example)",
        "  :::link-details[https://one.example]",
        "  title: One Title",
        "  description: First desc",
        "  :::",
        "  :::link-details[https://two.example]",
        "  title: Two Title",
        "  image: /media/two.webp",
        "  :::",
        "- Next item",
      ].join("\n"),
    )

    // Updating existing block replaces it in place rather than duplicating
    const [firstLink3] = findMarkdownLinksInText(withTwo)
    expect(firstLink3).toBeDefined()
    if (!firstLink3) return

    const updatedOne = upsertLinkDetailsBlock(withTwo, firstLink3, {
      url: "https://one.example",
      title: "One Updated",
      description: "Updated desc",
      image: "https://cdn.example.com/media/one.webp",
    })

    expect(updatedOne).toContain("  title: One Updated")
    expect(updatedOne).not.toContain("  title: One Title")
    expect(updatedOne.match(/:::link-details\[https:\/\/one\.example\]/g)).toHaveLength(1)
  })

  test("enrichRenderedLinksHtml attaches escaped data-link-* attributes to matching anchors", () => {
    const html = `<p>Visit <a href="https://example.com/?a=1&amp;b=2" class="memo-link">Site</a> now.</p>`
    const enriched = enrichRenderedLinksHtml(html, [
      {
        url: "https://example.com/?a=1&b=2",
        title: 'Title "Quoted" & <Tag>',
        description: "Summary text",
        image: "https://cdn.example.com/media/123.webp",
      },
    ])

    expect(enriched).toContain('data-link-details="true"')
    expect(enriched).toContain('data-link-title="Title &quot;Quoted&quot; &amp; &lt;Tag&gt;"')
    expect(enriched).toContain('data-link-description="Summary text"')
    expect(enriched).toContain('data-link-image="https://cdn.example.com/media/123.webp"')
  })

  test("formatLinkDetailsBlock omits empty fields", () => {
    expect(
      formatLinkDetailsBlock({
        url: "https://example.com",
        title: "Hello",
        description: null,
        image: null,
      }),
    ).toBe([":::link-details[https://example.com]", "title: Hello", ":::"].join("\n"))
  })
})
