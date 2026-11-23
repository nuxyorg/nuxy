/**
 * `nuxy://com.nuxy.port-finder/3000` arrives as `committedQuery` "3000" → omnibar text ":3000".
 * Anything but a valid port is ignored: a deeplink only fills the query, it never acts.
 */
export function deeplinkQuery(committed: string): string | null {
  const path = (committed ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (!/^\d{1,5}$/.test(path)) return null
  const port = Number(path)
  return port >= 1 && port <= 65535 ? `:${port}` : null
}
