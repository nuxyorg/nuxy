/**
 * Canonicalize magnet URI forms browsers emit into `magnet:?…`.
 * Accepts `magnet:?xt=…`, `magnet://?xt=…`, and `magnet://xt=…`.
 * Kept in step with the other copies by scripts/lib/magnet-parity.test.mjs.
 */
export function canonicalizeMagnet(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  // magnet:?xt=… | magnet://?xt=… | magnet://xt=… — not bare magnet:xt=…
  const match = /^(magnet:)(?:\/\/\??|\?)(.+)$/i.exec(trimmed)
  if (!match) return null
  return `magnet:?${match[2]}`
}

/** True when the trimmed text is a magnet link or an http(s) URL pointing at a .torrent file. */
export function isTorrentLink(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (canonicalizeMagnet(trimmed)) return true
  return /^https?:\/\/\S+\.torrent(?:[?#]\S*)?$/i.test(trimmed)
}

/** Any whitespace or control character: one target per value, nothing smuggled in. */
function hasUnsafeChar(value: string): boolean {
  if (/\s/.test(value)) return true
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}
const BT_EXACT_TOPIC = /^urn:bt(?:ih|mh):[a-z0-9]+$/i
const HTTP_TORRENT = /^https?:\/\/[^/?#]+\/\S*\.torrent(?:[?#]\S*)?$/i
const FILE_TORRENT = /^file:\/\/\/[^?#]+\.torrent$/i

/**
 * Strict check for a single value handed to qBittorrent (`torrents/add` `urls`):
 * a magnet link with a BitTorrent exact topic (`xt=urn:btih:…` / `urn:btmh:…`),
 * an http(s) URL of a `.torrent` file, or a local `file:///….torrent`.
 * Rejects whitespace and control characters, so a value can never carry a
 * second, line-separated URL.
 */
export function isTorrentTarget(value: string): boolean {
  if (!value || hasUnsafeChar(value)) return false
  const magnet = canonicalizeMagnet(value)
  if (magnet) {
    const params = new URLSearchParams(magnet.slice('magnet:?'.length))
    return params.getAll('xt').some((xt) => BT_EXACT_TOPIC.test(xt))
  }
  return HTTP_TORRENT.test(value) || FILE_TORRENT.test(value)
}

/**
 * Splits text holding one torrent link per line (any line ending) and checks
 * each line on its own. Blank lines are dropped, repeated lines kept once.
 */
export function splitTorrentTargets(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = []
  const invalid: string[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r\n|\r|\n/)) {
    const value = line.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    ;(isTorrentTarget(value) ? valid : invalid).push(value)
  }
  return { valid, invalid }
}
