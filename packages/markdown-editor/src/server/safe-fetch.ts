/**
 * Fetch a user-supplied URL without reaching private networks (SSRF guard):
 * http(s) on default ports only, no credentials, every hop's host must resolve
 * only to public addresses, manual redirects (max 3), timeout and byte cap.
 */
import { lookup as dnsLookup } from "node:dns/promises"
import { isIP } from "node:net"

export type HostLookup = (hostname: string) => Promise<string[]>

export const defaultLookup: HostLookup = async (hostname) =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => a.address)

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0
}

const V4_BLOCKS: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]

function isPrivateV4(ip: string): boolean {
  const n = v4ToInt(ip)
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
    return (n & mask) === (v4ToInt(base) & mask)
  })
}

function expandV6(ip: string): number[] | null {
  let addr = ip.toLowerCase().split("%")[0] ?? ""
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(addr)
  if (v4?.[1]) {
    const n = v4ToInt(v4[1])
    addr = addr.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`
  }
  const [head, tail] = addr.split("::") as [string, string | undefined]
  const h = head ? head.split(":") : []
  const t = tail ? tail.split(":") : []
  const fill = addr.includes("::") ? 8 - h.length - t.length : 0
  const parts = [...h, ...Array(Math.max(0, fill)).fill("0"), ...t].map((x) =>
    Number.parseInt(x || "0", 16),
  )
  return parts.length === 8 && parts.every((x) => Number.isFinite(x)) ? parts : null
}

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return isPrivateV4(ip)
  if (family !== 6) return true
  const p = expandV6(ip)
  if (!p) return true
  const [a = 0, b = 0, , , , f = 0, g = 0, h = 0] = p
  if (p.every((x) => x === 0)) return true // ::
  if (p.slice(0, 7).every((x) => x === 0) && h === 1) return true // ::1
  // IPv4-mapped / NAT64 / IPv4-compatible: judge the embedded IPv4.
  const embedded = `${g >>> 8}.${g & 0xff}.${h >>> 8}.${h & 0xff}`
  if (p.slice(0, 5).every((x) => x === 0) && (f === 0xffff || f === 0)) return isPrivateV4(embedded)
  if (a === 0x64 && b === 0xff9b) return isPrivateV4(embedded)
  if ((a & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
  if ((a & 0xffc0) === 0xfe80) return true // link-local
  if ((a & 0xff00) === 0xff00) return true // multicast
  if (a === 0x2001 && b === 0x0db8) return true // documentation
  if (a === 0x2002) return isPrivateV4(`${b >>> 8}.${b & 0xff}.${p[2]! >>> 8}.${p[2]! & 0xff}`) // 6to4
  return false
}

export class SafeFetchError extends Error {
  constructor(
    readonly code:
      | "invalid_url"
      | "blocked_address"
      | "too_large"
      | "bad_status"
      | "bad_type"
      | "timeout"
      | "too_many_redirects",
    message = code,
  ) {
    super(message)
  }
}

export interface SafeFetchOptions {
  maxBytes: number
  /** Return false to reject the response content-type. */
  acceptType?: (contentType: string) => boolean
  timeoutMs?: number
  maxRedirects?: number
  lookup?: HostLookup
  fetchImpl?: typeof fetch
}

async function assertPublicUrl(raw: string | URL, lookup: HostLookup): Promise<URL> {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new SafeFetchError("invalid_url")
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new SafeFetchError("invalid_url")
  if (u.username || u.password) throw new SafeFetchError("invalid_url")
  if (u.port && u.port !== "80" && u.port !== "443") throw new SafeFetchError("invalid_url")
  const host = u.hostname.replace(/^\[|\]$/g, "")
  const addresses = isIP(host) ? [host] : await lookup(host).catch(() => [])
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new SafeFetchError("blocked_address")
  }
  return u
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<{ url: string; contentType: string; bytes: Uint8Array }> {
  const lookup = options.lookup ?? defaultLookup
  const fetchImpl = options.fetchImpl ?? fetch
  const signal = AbortSignal.timeout(options.timeoutMs ?? 8000)
  let current = await assertPublicUrl(rawUrl, lookup)
  for (let hop = 0; ; hop++) {
    let res: Response
    try {
      res = await fetchImpl(current, {
        redirect: "manual",
        signal,
        headers: { "user-agent": "MarkdownEditorBot/1.0 (+link preview)", accept: "*/*" },
      })
    } catch (error) {
      if (signal.aborted) throw new SafeFetchError("timeout")
      throw error
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location")
      if (!location || hop >= (options.maxRedirects ?? 3))
        throw new SafeFetchError("too_many_redirects")
      current = await assertPublicUrl(new URL(location, current), lookup)
      continue
    }
    if (!res.ok || !res.body) throw new SafeFetchError("bad_status")
    const contentType =
      (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? ""
    if (options.acceptType && !options.acceptType(contentType)) throw new SafeFetchError("bad_type")
    const declared = Number(res.headers.get("content-length") ?? "0")
    if (declared > options.maxBytes) throw new SafeFetchError("too_large")
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > options.maxBytes) {
        await reader.cancel().catch(() => {})
        throw new SafeFetchError("too_large")
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      bytes.set(c, offset)
      offset += c.byteLength
    }
    return { url: current.href, contentType, bytes }
  }
}
