import type { MetaResult } from '../types.ts'

export const MAX_RECENTS = 10

/** Coerce stored JSON into a clean MetaResult[] (defensive against malformed files). */
export function parseRecents(raw: unknown): MetaResult[] {
  if (!Array.isArray(raw)) return []
  const out: MetaResult[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    if (typeof m.id !== 'string' || typeof m.name !== 'string') continue
    if (m.type !== 'movie' && m.type !== 'series') continue
    out.push({
      id: m.id,
      type: m.type,
      name: m.name,
      year: typeof m.year === 'string' ? m.year : '',
      poster: typeof m.poster === 'string' ? m.poster : '',
    })
  }
  return out
}

/** Move the title to the front and cap the list length. */
export function touchRecent(list: MetaResult[], meta: MetaResult): MetaResult[] {
  const next = [meta, ...list.filter((item) => item.id !== meta.id)]
  return next.slice(0, MAX_RECENTS)
}
