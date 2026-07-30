const IMDB_ID_RE = /^tt\d{7,8}$/i
const KITSU_ID_RE = /^kitsu:\d+$/i

/** Returns a normalized Stremio meta id when the query is a direct lookup. */
export function parseDirectMetaId(query: string): string | null {
  const trimmed = query.trim()
  if (!trimmed) return null
  if (IMDB_ID_RE.test(trimmed)) return trimmed.toLowerCase()
  if (KITSU_ID_RE.test(trimmed)) return trimmed.toLowerCase()
  return null
}
