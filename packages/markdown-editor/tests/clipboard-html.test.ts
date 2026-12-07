import { describe, expect, test } from "vitest"
import {
  convertClipboardHtmlToMarkdown,
  inlineClipboardImages,
} from "../src/core/clipboard-html.js"

const VOID_TAGS = new Set(["BR", "HR", "IMG", "INPUT", "META", "LINK", "SOURCE", "BASE"])

class TestTextNode {
  readonly nodeType = 3
  constructor(public nodeValue: string) {}
  get textContent(): string {
    return this.nodeValue
  }
}

class TestElement {
  readonly nodeType = 1
  readonly tagName: string
  readonly childNodes: Array<TestElement | TestTextNode> = []
  parentElement: TestElement | null = null

  constructor(
    tagName: string,
    private readonly attrs: Record<string, string> = {},
  ) {
    this.tagName = tagName.toUpperCase()
  }

  get children(): TestElement[] {
    return this.childNodes.filter((n): n is TestElement => n instanceof TestElement)
  }

  get checked(): boolean {
    return "checked" in this.attrs
  }

  get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join("")
  }

  getAttribute(name: string): string | null {
    return name.toLowerCase() in this.attrs ? this.attrs[name.toLowerCase()] : null
  }

  appendChild(node: TestElement | TestTextNode): void {
    if (node instanceof TestElement) node.parentElement = this
    this.childNodes.push(node)
  }

  closest(tag: string): TestElement | null {
    const target = tag.toUpperCase()
    let cur: TestElement | null = this
    while (cur) {
      if (cur.tagName === target) return cur
      cur = cur.parentElement
    }
    return null
  }

  private matchesSimple(selector: string): boolean {
    const s = selector.trim()
    if (s.startsWith(":scope > ")) {
      const rest = s.slice(":scope > ".length)
      return this.matchesSimple(rest)
    }
    if (s === "[style]") return this.getAttribute("style") !== null
    if (s === "a[href]") return this.tagName === "A" && this.getAttribute("href") !== null
    if (s === 'input[type="checkbox"]') {
      return this.tagName === "INPUT" && this.getAttribute("type") === "checkbox"
    }
    return this.tagName === s.toUpperCase()
  }

  querySelectorAll(selector: string): TestElement[] {
    const parts = selector.split(",").map((p) => p.trim())
    const out: TestElement[] = []

    const visit = (el: TestElement, depth: number) => {
      for (const child of el.children) {
        const matched = parts.some((part) => {
          if (part.startsWith(":scope > ")) {
            const chain = part
              .slice(":scope > ".length)
              .split(">")
              .map((x) => x.trim())
            if (chain.length === 1 && depth === 0) return child.matchesSimple(chain[0])
            if (chain.length === 2 && depth === 1 && child.parentElement?.matchesSimple(chain[0])) {
              return child.matchesSimple(chain[1])
            }
            return false
          }
          return child.matchesSimple(part)
        })
        if (matched) out.push(child)
        visit(child, depth + 1)
      }
    }

    visit(this, 0)
    return out
  }

  querySelector(selector: string): TestElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const match of raw.matchAll(re)) {
    const name = match[1].toLowerCase()
    const val = match[2] ?? match[3] ?? match[4] ?? ""
    attrs[name] = val
  }
  return attrs
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, "\u00a0")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function parseTestHtml(html: string): Document {
  const body = new TestElement("body")
  const stack: TestElement[] = [body]
  const tokenRe =
    /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+(?:"[^"]*"|'[^']*'|[^"'<>])*)?)\s*\/?>|([^<]+)/g

  for (const match of html.matchAll(tokenRe)) {
    const [, closeTag, openTag, attrRaw, text] = match
    if (text !== undefined) {
      stack[stack.length - 1].appendChild(new TestTextNode(decodeEntities(text)))
    } else if (closeTag) {
      const target = closeTag.toUpperCase()
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === target) {
          stack.length = i
          break
        }
      }
    } else if (openTag) {
      const upper = openTag.toUpperCase()
      const el = new TestElement(upper, attrRaw ? parseAttributes(attrRaw) : {})
      stack[stack.length - 1].appendChild(el)
      const selfClosing = VOID_TAGS.has(upper) || (attrRaw?.trimEnd().endsWith("/") ?? false)
      if (!selfClosing && upper !== "HTML" && upper !== "BODY" && upper !== "HEAD") {
        stack.push(el)
      }
    }
  }

  return {
    body,
    querySelector: (selector: string) => body.querySelector(selector),
  } as unknown as Document
}

describe("convertClipboardHtmlToMarkdown", () => {
  test("converts headings, emphasis, links, blockquotes, and code blocks cleanly", () => {
    const html = `<!--StartFragment-->
      <h2>Release Notes</h2>
      <p>Hello <strong>world </strong>and <em>friends</em> with <del>old</del> <code>inline()</code>.</p>
      <p>Read <a href="https://example.com/notes(v1)">the guide</a>.</p>
      <blockquote><p>First line</p><p>Second line</p></blockquote>
      <pre><code class="language-ts">const x = 1\nconsole.log(x)</code><button>Copy</button></pre>
    <!--EndFragment-->`

    const result = convertClipboardHtmlToMarkdown(html, "fallback", parseTestHtml)
    expect(result.usedHtml).toBe(true)
    expect(result.images).toEqual([])
    expect(result.markdown).toBe(
      [
        "## Release Notes",
        "",
        "Hello **world** and *friends* with ~~old~~ `inline()`.",
        "",
        "Read [the guide](https://example.com/notes%28v1%29).",
        "",
        "> First line",
        ">",
        "> Second line",
        "",
        "```ts",
        "const x = 1",
        "console.log(x)",
        "```",
      ].join("\n"),
    )
  })

  test("preserves exact inline and block positions of webpage images", () => {
    const html = `
      <p>Before image text</p>
      <figure>
        <img src="https://example.com/chart.png" alt="Sales [2026]" />
        <figcaption>Q1 chart</figcaption>
      </figure>
      <p>Middle text with lazy image <img src="data:image/svg+xml,<svg></svg>" data-src="https://example.com/photo.jpg" alt="Photo" /> and duplicate <img src="https://example.com/chart.png" alt="Chart" />.</p>
      <img src="https://tracker.example/pixel.gif" width="1" height="1" />
    `

    const result = convertClipboardHtmlToMarkdown(html, "Before image text", parseTestHtml)
    expect(result.usedHtml).toBe(true)
    expect(result.images).toEqual([
      {
        placeholder: "__MD_CLIP_IMG_0__",
        src: "https://example.com/chart.png",
        alt: "Sales 2026",
      },
      {
        placeholder: "__MD_CLIP_IMG_1__",
        src: "https://example.com/photo.jpg",
        alt: "Photo",
      },
    ])
    expect(result.markdown).toBe(
      [
        "Before image text",
        "",
        "![Sales 2026](__MD_CLIP_IMG_0__)",
        "*Q1 chart*",
        "",
        "Middle text with lazy image ![Photo](__MD_CLIP_IMG_1__) and duplicate ![Sales 2026](__MD_CLIP_IMG_0__).",
      ].join("\n"),
    )
  })

  test("converts unordered, ordered, nested, and task lists plus tables", () => {
    const html = `
      <ul>
        <li><input type="checkbox" checked /> Done task</li>
        <li><input type="checkbox" /> Open task
          <ol>
            <li>Step one</li>
            <li>Step two</li>
          </ol>
        </li>
      </ul>
      <table>
        <thead><tr><th>Name</th><th>Role</th></tr></thead>
        <tbody><tr><td>Brian</td><td>Builder | Admin</td></tr></tbody>
      </table>
    `

    const result = convertClipboardHtmlToMarkdown(html, "Done task", parseTestHtml)
    expect(result.markdown).toBe(
      [
        "- [x] Done task",
        "- [ ] Open task",
        "  1. Step one",
        "  2. Step two",
        "",
        "| Name | Role |",
        "| --- | --- |",
        "| Brian | Builder \\| Admin |",
      ].join("\n"),
    )
  })

  test("supports Google Docs / Notion inline span styles", () => {
    const html = `<p><span style="font-weight: 700">Important</span> and <span style="font-style: italic">subtle</span></p>`
    const result = convertClipboardHtmlToMarkdown(html, "Important and subtle", parseTestHtml)
    expect(result.usedHtml).toBe(true)
    expect(result.markdown).toBe("**Important** and *subtle*")
  })

  test("lifts heading inside anchor tag and resolves base href", () => {
    const html = `<base href="https://blog.example.com/posts/1" /><a href="/guide"><h3>Read Full Guide</h3></a><p><img src="/img/hero.png" alt="Hero" /></p>`
    const result = convertClipboardHtmlToMarkdown(html, "Read Full Guide", parseTestHtml)
    expect(result.markdown).toBe(
      [
        "### [Read Full Guide](https://blog.example.com/guide)",
        "",
        "![Hero](__MD_CLIP_IMG_0__)",
      ].join("\n"),
    )
    expect(result.images).toEqual([
      {
        placeholder: "__MD_CLIP_IMG_0__",
        src: "https://blog.example.com/img/hero.png",
        alt: "Hero",
      },
    ])
  })

  test("falls back to plain text when HTML is a code-editor syntax-highlighted wrapper", () => {
    const vsCodeHtml = `<meta charset='utf-8'><div style="color: #d4d4d4; font-family: Consolas, monospace; white-space: pre;"><div><span style="color: #569cd6;"># Raw Markdown</span></div><div><span>- keep *exact* text</span></div></div>`
    const plain = "# Raw Markdown\n- keep *exact* text"

    const result = convertClipboardHtmlToMarkdown(vsCodeHtml, plain, parseTestHtml)
    expect(result.usedHtml).toBe(false)
    expect(result.markdown).toBe(plain)
  })
})

describe("inlineClipboardImages", () => {
  test("keeps http(s) images and drops data/blob images", () => {
    const md = "a ![Chart](__MD_CLIP_IMG_0__)\n\n![x](__MD_CLIP_IMG_1__)\n\n\nb"
    const out = inlineClipboardImages(md, [
      { placeholder: "__MD_CLIP_IMG_0__", src: "https://cdn.example.com/c (1).png", alt: "Chart" },
      { placeholder: "__MD_CLIP_IMG_1__", src: "data:image/png;base64,AAAA", alt: "x" },
    ])
    expect(out).toBe("a ![Chart](https://cdn.example.com/c%20%281%29.png)\n\nb")
  })
})

describe("iframe paste", () => {
  test("turns an http(s) iframe into a plain link, not an embed", () => {
    const out = convertClipboardHtmlToMarkdown(
      '<p><strong>Watch</strong></p><iframe src="https://www.youtube.com/embed/abc"></iframe>',
      "Watch",
      (html) => new DOMParser().parseFromString(html, "text/html"),
    )
    expect(out.markdown).toContain(
      "[https://www.youtube.com/embed/abc](https://www.youtube.com/embed/abc)",
    )
    expect(out.markdown).not.toContain("@[embed]")
  })
})
