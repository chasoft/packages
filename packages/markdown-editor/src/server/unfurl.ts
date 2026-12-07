/** Minimal OpenGraph / <title> extraction for link previews. */
export interface UnfurlResult {
  title: string | null
  description: string | null
  image: string | null
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
}

function clean(value: string | null | undefined, max: number): string | null {
  if (!value) return null
  const text = decodeEntities(value).replace(/\s+/g, " ").trim()
  return text ? text.slice(0, max) : null
}

function meta(html: string, names: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase()
    if (!key || !names.includes(key)) continue
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]
    if (content) return content
  }
  return null
}

export function unfurlHtml(html: string, pageUrl: string): UnfurlResult {
  const head = html.slice(0, 200_000)
  const title = clean(
    meta(head, ["og:title", "twitter:title"]) ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1],
    200,
  )
  const description = clean(
    meta(head, ["og:description", "twitter:description", "description"]),
    300,
  )
  let image: string | null = null
  const rawImage = meta(head, ["og:image", "og:image:url", "twitter:image"])
  if (rawImage) {
    try {
      const u = new URL(decodeEntities(rawImage), pageUrl)
      if (u.protocol === "https:") image = u.href
    } catch {}
  }
  return { title, description, image }
}
