/** Path prefixes that only name the action; the rest of the path is the query. */
const ACTION_PREFIXES = new Set(['search', 'install'])

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Turns a `nuxy://com.nuxy.packages/<path>?<query>` suffix (delivered to the
 * tool as `committedQuery`) into an omnibar search query:
 * `search?q=a+b` / `?q=a+b` / `search/a%20b` → "a b" (free text);
 * `a%20b` / `install/a%20b` → "a, b" (a package list, see `splitQueryGroups`).
 * Returns null when nothing usable is present.
 */
export function deeplinkQuery(committed: string): string | null {
  const raw = (committed ?? '').trim()
  if (!raw) return null
  const qIndex = raw.indexOf('?')
  if (qIndex >= 0) {
    const q = new URLSearchParams(raw.slice(qIndex + 1)).get('q')?.trim()
    if (q) return q
  }
  const path = (qIndex >= 0 ? raw.slice(0, qIndex) : raw).replace(/^\/+|\/+$/g, '')
  const segments = path.split('/').filter(Boolean)
  const action = segments.length > 0 && ACTION_PREFIXES.has(segments[0]) ? segments[0] : null
  if (action && segments.length === 1) return null
  if (action) segments.shift()
  const text = decode(segments.join('/')).trim()
  if (!text) return null
  // search/… is free text; a bare path or install/… names packages: one list entry each.
  if (action === 'search') return text
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .join(', ')
}
