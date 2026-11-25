import { pathToFileURL } from 'url'

/**
 * Canonicalize magnet URI forms browsers / OS handlers emit into `magnet:?…`.
 * Accepts `magnet:?xt=…`, `magnet://?xt=…`, and `magnet://xt=…`.
 * Kept in step with the other copies by scripts/lib/magnet-parity.test.mjs.
 */
export function canonicalizeMagnet(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // magnet:?xt=… | magnet://?xt=… | magnet://xt=… — not bare magnet:xt=…
  const match = /^(magnet:)(?:\/\/\??|\?)(.+)$/i.exec(trimmed)
  if (!match) return null
  return `magnet:?${match[2]}`
}

/**
 * Normalize an OS-delivered magnet / torrent target into a URL string the
 * qbittorrent extension can pass to WebUI `urls=`.
 */
export function normalizeTorrentTarget(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const magnet = canonicalizeMagnet(trimmed)
  if (magnet) return magnet

  const lower = trimmed.toLowerCase()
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
