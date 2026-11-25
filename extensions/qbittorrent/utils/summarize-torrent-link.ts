import { canonicalizeMagnet } from './torrent-link.ts'

export interface TorrentLinkSummary {
  /** Human-readable name (dn=, file name, or short hash). */
  title: string
  /** Secondary line (short info hash or host). */
  detail: string
}

function decodeDn(raw: string): string {
  const spaced = raw.replace(/\+/g, ' ')
  try {
    return decodeURIComponent(spaced)
  } catch {
    return spaced
  }
}

function shortHash(hash: string): string {
  if (hash.length <= 12) return hash
  return `${hash.slice(0, 8)}…${hash.slice(-5)}`
}

/**
 * Turns a magnet / .torrent URL into a short title + detail for the add /
 * confirm panels — never dump the full tracker wall into the UI.
 */
export function summarizeTorrentLink(url: string): TorrentLinkSummary {
  const trimmed = url.trim()
  const magnet = canonicalizeMagnet(trimmed)
  if (magnet) {
    const params = new URLSearchParams(magnet.slice('magnet:?'.length))
    const xt = params.getAll('xt').find((value) => /^urn:bt(?:ih|mh):/i.test(value)) ?? ''
    const hash = xt.replace(/^urn:bt(?:ih|mh):/i, '')
    const detail = hash ? shortHash(hash) : ''
    const dn = params.get('dn')
    if (dn) return { title: decodeDn(dn), detail }
    return { title: detail || 'magnet', detail }
  }

  try {
    const parsed = new URL(trimmed)
    if (/^https?:$/i.test(parsed.protocol) && /\.torrent$/i.test(parsed.pathname)) {
      const parts = parsed.pathname.split('/').filter(Boolean)
      const file = parts[parts.length - 1] || parsed.pathname
      return { title: decodeURIComponent(file), detail: parsed.hostname }
    }
  } catch {
    // fall through
  }

  if (trimmed.length > 48) return { title: `${trimmed.slice(0, 48)}…`, detail: '' }
  return { title: trimmed || 'torrent', detail: '' }
}
