// cspell:words subrip ttml EXTM
/**
 * Previews of a media row, fetched by the backend with the page's context:
 * images (and cover thumbnails) as `data:` URLs, text files and subtitles as
 * text. The frontend never sees the URL, cookies or headers.
 */
import type { PreviewResult, PreviewType, StoredMedia } from '../types.ts'

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_TEXT_BYTES = 64 * 1024
const TIMEOUT_MS = 15_000

const TEXT_MIME_RE = /^(?:text\/|application\/(?:json|xml|x-subrip|ttml\+xml)\b)/i
const TEXT_EXT_RE = /\.(?:txt|vtt|srt|ass|ssa|json|xml|csv|md|log|nfo)$/i
/** Never forwarded from the media's own headers. */
const DROPPED_HEADER_RE = /^(?:cookie|host|content-length|range|connection|sec-.*|:.*)$/i

function pathOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** What preview a media item gets: the image itself, its text, its cover, or none. */
export function previewTypeOf(
  m: Pick<StoredMedia, 'kind' | 'mime' | 'url' | 'coverUrl'>
): PreviewType | null {
  if (m.kind === 'image') return 'image'
  if (m.kind === 'subtitle') return 'text'
  if ((m.mime && TEXT_MIME_RE.test(m.mime)) || TEXT_EXT_RE.test(pathOf(m.url))) return 'text'
  if (m.coverUrl) return 'thumbnail'
  return null
}

/** Request headers for `url`: cookie and the media's own headers only on the media host. */
export function previewHeaders(m: StoredMedia, url: string): Record<string, string> {
  const headers: Record<string, string> = {}
  if (m.userAgent) headers['User-Agent'] = m.userAgent
  if (m.referer) headers.Referer = m.referer
  const host = hostOf(url)
  if (host && host === hostOf(m.url)) {
    for (const [name, value] of Object.entries(m.headers)) {
      if (!DROPPED_HEADER_RE.test(name)) headers[name] = value
    }
  }
  if (m.cookie && m.cookieDomain && host === m.cookieDomain) headers.Cookie = m.cookie
  return headers
}

function imageMime(bytes: Uint8Array): string | null {
  const b = bytes
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
    if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  }
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11])
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  return null
}

/** Reads at most `limit` bytes; `over` tells whether the body had more. */
async function readLimited(
  res: Response,
  limit: number
): Promise<{ bytes: Uint8Array; over: boolean }> {
  const reader = res.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), over: false }
  const chunks: Uint8Array[] = []
  let size = 0
  let over = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size > limit) {
      over = true
      await reader.cancel().catch(() => {})
      break
    }
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    bytes.set(c, offset)
    offset += c.length
  }
  return { bytes: bytes.subarray(0, Math.min(size, limit)), over }
}

/** Fetches a preview; any failure (network, status, type, size) gives `null`. */
export async function fetchPreview(
  fetchFn: typeof fetch,
  url: string,
  headers: Record<string, string>,
  type: PreviewType
): Promise<PreviewResult | null> {
  try {
    const res = await fetchFn(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return null
    if (type === 'text') {
      const { bytes, over } = await readLimited(res, MAX_TEXT_BYTES)
      const data = new TextDecoder('utf-8').decode(bytes)
      return { type, data, truncated: over }
    }
    const { bytes, over } = await readLimited(res, MAX_IMAGE_BYTES)
    if (over) return null
    const mime = imageMime(bytes)
    if (!mime) return null
    return {
      type,
      data: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`,
      truncated: false,
    }
  } catch {
    return null
  }
}

/** First segment URI of an HLS playlist, resolved against the playlist URL. */
function firstSegment(playlist: string, base: string): { url: string; more: boolean } | null {
  const uris = playlist
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
  if (uris.length === 0) return null
  try {
    return { url: new URL(uris[0], base).toString(), more: uris.length > 1 }
  } catch {
    return null
  }
}

/**
 * Text preview of a subtitle. A WebVTT/SRT file is shown as is; an HLS
 * subtitle playlist (`#EXTM3U`) shows its first segment (`truncated` when
 * there are more).
 */
export async function fetchSubtitlePreview(
  fetchFn: typeof fetch,
  url: string,
  /** Headers, or headers per URL (a segment may live on another host: no cookie there). */
  headers: Record<string, string> | ((url: string) => Record<string, string>)
): Promise<PreviewResult | null> {
  const headersFor = typeof headers === 'function' ? headers : () => headers
  const res = await fetchPreview(fetchFn, url, headersFor(url), 'text')
  if (!res || !res.data.trimStart().startsWith('#EXTM3U')) return res
  const segment = firstSegment(res.data, url)
  if (!segment) return null
  const first = await fetchPreview(fetchFn, segment.url, headersFor(segment.url), 'text')
  return first ? { ...first, truncated: first.truncated || segment.more } : null
}
