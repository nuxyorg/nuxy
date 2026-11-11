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
 * `search?q=a+b` / `?q=a+b` → "a b", `a%20b` → "a b", `install/ffmpeg` → "ffmpeg".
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
  if (segments.length > 1 && ACTION_PREFIXES.has(segments[0])) segments.shift()
  else if (segments.length === 1 && ACTION_PREFIXES.has(segments[0])) return null
  const text = decode(segments.join('/')).trim()
  return text || null
}
