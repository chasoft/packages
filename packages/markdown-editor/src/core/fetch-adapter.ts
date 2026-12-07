import type { EditorAsset, EditorAttachmentAdapter } from "./types.js"

/**
 * Client adapter for the bundled server handlers (`server/createAttachmentHandlers`)
 * mounted at `endpoint`. Apps with their own storage API write their own adapter.
 */
export function createFetchAdapter(
  endpoint: string,
  init: RequestInit = {},
): EditorAttachmentAdapter {
  async function call<T>(body: BodyInit, json: boolean, signal?: AbortSignal): Promise<T> {
    const res = await fetch(endpoint, {
      ...init,
      method: "POST",
      credentials: init.credentials ?? "same-origin",
      headers: json
        ? { ...(init.headers ?? {}), "content-type": "application/json" }
        : init.headers,
      body,
      signal,
    })
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      data?: T
      error?: string
    } | null
    if (!res.ok || !data?.ok) throw new Error(data?.error ?? `http_${res.status}`)
    return data.data as T
  }
  const post = <T>(payload: Record<string, unknown>, signal?: AbortSignal) =>
    call<T>(JSON.stringify(payload), true, signal)

  return {
    upload(file, options) {
      const form = new FormData()
      form.append("file", file)
      return call<EditorAsset>(form, false, options?.signal)
    },
    importUrl: (url, options) => post<EditorAsset>({ action: "import", url }, options?.signal),
    resolve: (urls) => post<Record<string, EditorAsset>>({ action: "resolve", urls }),
    rename: (asset, filename) => post<EditorAsset>({ action: "rename", id: asset.id, filename }),
    async remove(asset) {
      await post({ action: "delete", id: asset.id })
    },
    unfurl: (url) => post({ action: "unfurl", url }),
  }
}
