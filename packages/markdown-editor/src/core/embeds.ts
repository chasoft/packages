/**
 * Allowlisted iframe embeds. Only providers listed here (or passed by the app) ever
 * render; any other URL stays a plain link. Syntax: a line containing only
 * `@[embed](https://…)` (aliases `@[youtube](…)`, `@[video](…)`).
 */
export interface EmbedInfo {
  provider: string
  embedUrl: string
  aspectRatio: string
  allow?: string
}

/** Maps a user URL to a canonical embed URL, or null when the provider does not match. */
export type EmbedProvider = (url: URL) => EmbedInfo | null

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/

export const youtubeEmbed: EmbedProvider = (u) => {
  const host = u.hostname.toLowerCase()
  let id = ""
  if (host === "youtu.be") id = u.pathname.slice(1)
  else if (
    ["www.youtube.com", "youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].includes(host)
  ) {
    if (u.pathname.startsWith("/embed/")) id = u.pathname.slice(7)
    else if (u.pathname.startsWith("/shorts/")) id = u.pathname.slice(8)
    else if (u.pathname === "/watch") id = u.searchParams.get("v") ?? ""
  } else return null
  id = id.split("/")[0] ?? ""
  if (!YOUTUBE_ID_RE.test(id)) return null
  return {
    provider: "youtube",
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
    aspectRatio: "16/9",
    allow:
      "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
  }
}

/** Build a provider for a site that serves its own embeddable pages, e.g. a game viewer. */
export function pathEmbed(options: {
  provider: string
  hosts: readonly string[]
  /** Regex with one capture group for the id, tested against the pathname. */
  path: RegExp
  /** Canonical embed URL for an id. */
  embedUrl: (id: string) => string
  aspectRatio?: string
}): EmbedProvider {
  return (u) => {
    if (!options.hosts.includes(u.hostname.toLowerCase())) return null
    const id = options.path.exec(u.pathname)?.[1]
    if (!id || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null
    return {
      provider: options.provider,
      embedUrl: options.embedUrl(id),
      aspectRatio: options.aspectRatio ?? "16/9",
      allow: "fullscreen",
    }
  }
}

export const DEFAULT_EMBED_PROVIDERS: readonly EmbedProvider[] = [youtubeEmbed]

export function resolveEmbed(
  raw: string,
  providers: readonly EmbedProvider[] = DEFAULT_EMBED_PROVIDERS,
): EmbedInfo | null {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null
  if (u.username || u.password || (u.port && u.port !== "443" && u.port !== "80")) return null
  for (const provider of providers) {
    const info = provider(u)
    if (info) return info
  }
  return null
}

/** True when `src` is exactly a canonical embed URL produced by one of the providers. */
export function isAllowedEmbedSrc(
  src: string,
  providers: readonly EmbedProvider[] = DEFAULT_EMBED_PROVIDERS,
): boolean {
  const info = resolveEmbed(src, providers)
  return info !== null && info.embedUrl === src
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
}

export function renderEmbedHtml(
  url: string,
  providers: readonly EmbedProvider[] = DEFAULT_EMBED_PROVIDERS,
): string | null {
  const embed = resolveEmbed(url, providers)
  if (!embed) return null
  const allow = embed.allow ? ` allow="${escapeAttr(embed.allow)}"` : ""
  return `<iframe class="md-embed md-embed--${escapeAttr(embed.provider)}" src="${escapeAttr(embed.embedUrl)}" title="Embedded ${escapeAttr(embed.provider)}" loading="lazy"${allow} allowfullscreen></iframe>`
}

/** Extract the src URL from raw pasted iframe HTML, if present. */
export function extractIframeSrc(text: string): string | null {
  if (!text?.includes("<iframe")) return null
  const match = text.match(/<iframe\s+[^>]*src=["']([^"']+)["']/i)
  return match?.[1]?.trim() ?? null
}

/** A line holding only `@[embed](url)`; group 1 = url. */
export const EMBED_LINE_RE = /^[ \t]*@\[(?:embed|youtube|video)\]\((https?:\/\/[^\s)]+)\)[ \t]*$/gim
