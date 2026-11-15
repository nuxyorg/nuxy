import { pathToFileURL } from 'url'

/**
 * Normalize an OS-delivered magnet / torrent target into a URL string the
 * qbittorrent extension can pass to WebUI `urls=`.
 */
export function normalizeTorrentTarget(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const lower = trimmed.toLowerCase()
  if (lower.startsWith('magnet:?')) return trimmed

  if (/^https?:\/\/\S+\.torrent(?:[?#]\S*)?$/i.test(trimmed)) return trimmed

  if (lower.startsWith('file://') && lower.includes('.torrent')) return trimmed

  if (trimmed.startsWith('/') && lower.endsWith('.torrent')) {
    // Percent-encode spaces, '#', '?' etc. so the path survives as one URL.
    return pathToFileURL(trimmed).href
  }

  return null
}

/** Build `nuxy://qbittorrent/add?url=…` with a fully encoded `url` param. */
export function buildQbittorrentAddDeeplink(raw: string): string | null {
  const target = normalizeTorrentTarget(raw)
  if (!target) return null
  return `nuxy://qbittorrent/add?url=${encodeURIComponent(target)}`
}
