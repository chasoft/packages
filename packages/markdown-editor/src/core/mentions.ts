/**
 * Trigger autocomplete helpers (for example `@name`). Pure text logic: the editor
 * owns the popup, the app owns the search and what gets inserted.
 */

/** Configuration for the `mentions` prop. `Item` is whatever your `search` returns. */
export interface MentionConfig<Item> {
  /** Character that opens the popup. Default "@". */
  trigger?: string
  /** Return matching items for the text typed after the trigger (may be async). */
  search(query: string): Item[] | Promise<Item[]>
  /** Markdown/text that replaces `<trigger><query>` when an item is picked. */
  insert(item: Item): string
  /** Text shown for an item in the popup. */
  label(item: Item): string
}

export interface MentionMatch {
  /** Index of the trigger character. */
  start: number
  /** Text between the trigger and the caret. */
  query: string
}

const MAX_QUERY_LENGTH = 40

/**
 * Finds an active trigger before `caret`: the trigger must start the text or follow
 * whitespace, and the query after it must not contain whitespace.
 */
export function findMentionMatch(text: string, caret: number, trigger = "@"): MentionMatch | null {
  if (!trigger) return null
  const before = text.slice(0, caret)
  const start = before.lastIndexOf(trigger)
  if (start < 0) return null
  const prev = start > 0 ? before[start - 1] : ""
  if (prev && !/\s/.test(prev)) return null
  const query = before.slice(start + trigger.length)
  if (/\s/.test(query) || query.length > MAX_QUERY_LENGTH) return null
  return { start, query }
}

/** Lowercase and strip accents so "Ân" matches "an". Handy inside a `search` function. */
export function foldAccents(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replaceAll("Đ", "D")
    .toLowerCase()
}
