/**
 * Mirror of src/electron/deeplink/torrent-target.ts for the OS launcher script
 * (runs without the Electron/Vite build graph).
 */

/**
 * Canonicalize magnet URI forms browsers emit into `magnet:?…`.
 * Kept in step with the other copies by scripts/lib/magnet-parity.test.mjs.
 */
export function canonicalizeMagnet(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null
  // magnet:?xt=… | magnet://?xt=… | magnet://xt=… — not bare magnet:xt=…
  const match = /^(magnet:)(?:\/\/\??|\?)(.+)$/i.exec(trimmed)
  if (!match) return null
  return `magnet:?${match[2]}`
}

export function normalizeTorrentTarget(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null

  const magnet = canonicalizeMagnet(trimmed)
  if (magnet) return magnet

  const lower = trimmed.toLowerCase()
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

/**
 * Resolve the magnet / torrent target from process argv.
 * Some launchers shell-split `magnet:?a=1&b=2` into multiple argv entries on `&`;
 * rejoin those so the full magnet reaches Nuxy.
 */
export function resolveTorrentTargetArgv(argv) {
  const args = argv.slice(2)
  if (args.length === 0) return undefined
  if (args.length === 1) return args[0]
  const first = args[0]
  if (/^magnet:/i.test(first) && args.every((a, i) => i === 0 || /^[a-z][a-z0-9]*=/i.test(a))) {
    return args.join('&')
  }
  return first
}
