// Team Chat message search: shared, pure helpers (query cleaning, snippets).

export const MIN_QUERY = 2
export const MAX_QUERY = 100

/** The search text, trimmed and capped; null when too short to search. */
export function cleanQuery(raw: string | null | undefined): string | null {
  const q = (raw || "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY)
  return q.length >= MIN_QUERY ? q : null
}

/** For SQL ILIKE: the query with %, _ and \ taken literally, wrapped in %…%. */
export function ilikePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/** Message text as people read it: @{contact:<id>:<name>} → @name. */
export function plainText(content: string | null | undefined): string {
  return (content || "").replace(/@\{contact:[^:}]+:([^}]+)\}/g, "@$1").replace(/\s+/g, " ").trim()
}

export interface Snippet {
  before: string
  match: string
  after: string
}

/** A short piece of the text around the first match, for highlighting. */
export function snippet(content: string | null | undefined, q: string, radius = 50): Snippet {
  const text = plainText(content)
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (at < 0) {
    const cut = text.length > radius * 2 ? `${text.slice(0, radius * 2)}…` : text
    return { before: cut, match: "", after: "" }
  }
  const start = Math.max(0, at - radius)
  const end = Math.min(text.length, at + q.length + radius)
  return {
    before: (start > 0 ? "…" : "") + text.slice(start, at),
    match: text.slice(at, at + q.length),
    after: text.slice(at + q.length, end) + (end < text.length ? "…" : ""),
  }
}

export interface SearchHit {
  id: string
  room_id: string
  /** "#general" or the other person's name for a DM. */
  room_label: string
  is_direct: boolean
  sender_id: string
  sender_name: string
  content: string
  created_at: string
  /** Set when the hit is a reply inside a thread (migration 111). */
  thread_id?: string | null
}
