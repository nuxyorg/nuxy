import { splitTorrentTargets } from './torrent-link.ts'

export interface AddDeeplinkResult {
  /** Valid torrent links, one per line of the `url` param, in order. */
  targets: string[]
  /** Lines of the `url` param that are not torrent links; never sent to qBittorrent. */
  invalid: string[]
}

/**
 * Parses the `committedQuery` forwarded by `nuxy-tool-host` for the
 * `nuxy://qbittorrent/add?url=...` deeplink. `url` may hold several links,
 * one per line; each line is checked on its own (`splitTorrentTargets`).
 * Returns null when the path isn't the "add" shape or lacks a `url` param.
 */
export function parseAddDeeplink(path: string): AddDeeplinkResult | null {
  if (!path) return null
  const [head, queryString = ''] = path.split('?')
  if (head !== 'add') return null

  const params = new URLSearchParams(queryString)
  const url = params.get('url')
  if (!url) return null

  const { valid, invalid } = splitTorrentTargets(url)
  return { targets: valid, invalid }
}
