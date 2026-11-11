/**
 * Mirror of src/electron/deeplink/torrent-target.ts for the OS launcher script
 * (runs without the Electron/Vite build graph).
 */

export function normalizeTorrentTarget(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null

  const lower = trimmed.toLowerCase()
  if (lower.startsWith('magnet:?')) return trimmed

  if (/^https?:\/\/\S+\.torrent(?:[?#]\S*)?$/i.test(trimmed)) return trimmed

  if (lower.startsWith('file://') && lower.includes('.torrent')) return trimmed

  if (trimmed.startsWith('/') && lower.endsWith('.torrent')) {
    return `file://${trimmed}`
  }

  return null
}

export function buildQbittorrentAddDeeplink(raw) {
  const target = normalizeTorrentTarget(raw)
  if (!target) return null
  return `nuxy://qbittorrent/add?url=${encodeURIComponent(target)}`
}
