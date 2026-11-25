export interface AddDeeplinkResult {
  url: string
  fileName?: string
}

/**
 * Parses the `committedQuery` forwarded by `nuxy-tool-host` for the
 * `nuxy://download-manager/add?url=...&fileName=...` deeplink. `path` is the
 * deeplink's path+query suffix verbatim, e.g. "add?url=https%3A%2F%2F...".
 * Returns null when the path isn't the "add" shape, or lacks a `url` param —
 * this is intentionally permissive (no throwing) since callers re-check this
 * on every update until it returns a result. The kernel only lets paths the
 * manifest's `deeplinks.schemes` declares through.
 */
export function parseAddDeeplink(path: string): AddDeeplinkResult | null {
  if (!path) return null
  const [head, queryString = ''] = path.split('?')
  if (head !== 'add') return null

  const params = new URLSearchParams(queryString)
  const url = params.get('url')
  if (!url) return null

  const fileName = params.get('fileName') ?? undefined
  return { url, fileName }
}

/**
 * Like {@link parseAddDeeplink}, but also accepts the batch form
 * `add?urls=<u1>\n<u2>&fileNames=<n1>\n<n2>` (newline-separated, `fileNames`
 * aligned by position and optional). One deeplink per batch: separate links
 * fired back to back race the tool mount and only the last one would land.
 * The kernel turns query params into a flat record, so repeated `url=` keys
 * cannot carry a list.
 */
export function parseAddDeeplinkItems(path: string): AddDeeplinkResult[] | null {
  const single = parseAddDeeplink(path)
  if (single) return [single]
  if (!path) return null
  const [head, queryString = ''] = path.split('?')
  if (head !== 'add') return null

  const params = new URLSearchParams(queryString)
  const lines = (value: string | null): string[] => (value ?? '').split(/\r?\n/)
  const names = lines(params.get('fileNames'))
  const items: AddDeeplinkResult[] = []
  lines(params.get('urls')).forEach((raw, i) => {
    const url = raw.trim()
    if (!url) return
    const fileName = names[i]?.trim() || undefined
    items.push({ url, fileName })
  })
  return items.length > 0 ? items : null
}
