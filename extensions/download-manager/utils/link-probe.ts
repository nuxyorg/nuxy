/**
 * What a link holds, learned before downloading it.
 *
 * - **Headers** (`linkProbeArgs` / `parseLinkProbe`): curl asks for the first byte only
 *   (`Range: bytes=0-0`), follows redirects and keeps the response headers. A `206`
 *   answer gives the full size in `Content-Range` and proves the server can send parts
 *   (split and resumed downloads); a server that ignores the range answers `200`, and
 *   `--max-filesize 1` stops curl right after its headers, so no body is downloaded.
 * - **Media** (`mediaProbeArgs` / `parseMediaProbe`, `thumbnailArgs`): ffprobe and ffmpeg
 *   read a video, audio file or image over http with range requests — only the parts
 *   they need — for its duration, size and codecs, and one frame as a thumbnail.
 */
import { isVideoFile } from './preview-clip.ts'

/** Marks curl's `--write-out` line after the headers. */
const MARK = '<<nuxy-probe>>'
/** Seconds a header probe may take. */
const PROBE_MAX_SECONDS = 10
/** Network read timeout of ffprobe / ffmpeg, in microseconds. */
const MEDIA_RW_TIMEOUT_US = 10_000_000
/** ffmpeg / ffprobe may only open these protocols (no local files from a playlist). */
const MEDIA_PROTOCOLS = 'http,https,tcp,tls'
/** Thumbnail width cap; smaller pictures keep their size. */
const THUMB_MAX_WIDTH = 640

export type LinkKind = 'video' | 'audio' | 'image' | 'page' | 'archive' | 'document' | 'file'

export interface LinkInfo {
  url: string
  /** Address after redirects. */
  finalUrl: string
  /** HTTP status of the last answer; null when no server answered. */
  status: number | null
  /** Full size in bytes, when the server says. */
  size: number | null
  /** Media type without parameters, lower case. */
  contentType: string | null
  /** From `Content-Disposition`, else the last segment of the final url. */
  fileName: string | null
  fileNameFromServer: boolean
  /** ISO date of `Last-Modified`. */
  lastModified: string | null
  /** The server sends parts of the file: split and resumed downloads work. */
  resumable: boolean
  server: string | null
  /** Hosts the request went through, first to last. */
  hosts: string[]
  kind: LinkKind
}

export interface MediaInfo {
  durationSec: number | null
  width: number | null
  height: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioChannels: number | null
  bitRate: number | null
  container: string | null
}

export function linkProbeArgs(url: string): string[] {
  return [
    '-sS',
    '-L',
    '--max-redirs',
    '10',
    '--proto',
    '=http,https',
    '--proto-redir',
    '=http,https',
    '--connect-timeout',
    '6',
    '--max-time',
    String(PROBE_MAX_SECONDS),
    '-r',
    '0-0',
    '--max-filesize',
    '1',
    '-o',
    '/dev/null',
    '-D',
    '-',
    '-w',
    `\n${MARK}%{http_code}|%{url_effective}\n`,
    url,
  ]
}

/** Name in a `Content-Disposition` header (`filename*=UTF-8''…` preferred), or null. */
export function parseContentDisposition(value: string): string | null {
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(value)
  if (extended) {
    try {
      const name = decodeURIComponent(extended[2].trim().replace(/^"|"$/g, ''))
      if (name.trim()) return name.trim()
    } catch {
      // Malformed escape: fall back to the plain name.
    }
  }
  const quoted = /filename\s*=\s*"([^"]*)"/i.exec(value)
  if (quoted?.[1].trim()) return quoted[1].trim()
  const plain = /filename\s*=\s*([^;"\s]+)/i.exec(value)
  return plain?.[1].trim() || null
}

const AUDIO_EXT = new Set(['mp3', 'flac', 'ogg', 'opus', 'm4a', 'wav', 'aac', 'wma'])
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'heic'])
const ARCHIVE_EXT = new Set([
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'tgz',
  'xz',
  'bz2',
  'zst',
  'iso',
  'img',
  'dmg',
  'deb',
  'rpm',
  'appimage',
  'exe',
  'msi',
])
const DOCUMENT_EXT = new Set(['pdf', 'epub', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'ppt', 'pptx'])
const ARCHIVE_TYPES =
  /^application\/(zip|x-zip-compressed|x-tar|gzip|x-gzip|x-xz|x-bzip2|zstd|x-7z-compressed|vnd\.rar|x-rar-compressed|x-iso9660-image|x-debian-package|x-rpm|x-msdownload|x-msi)$/

function extensionOf(name: string | null): string {
  if (!name) return ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** What sort of file a link gives, by its media type, else its name. */
export function linkKind(contentType: string | null, fileName: string | null): LinkKind {
  const type = contentType ?? ''
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('image/')) return 'image'
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'page'
  if (type === 'application/pdf' || type === 'application/epub+zip') return 'document'
  if (ARCHIVE_TYPES.test(type)) return 'archive'
  const ext = extensionOf(fileName)
  if (fileName && isVideoFile(fileName)) return 'video'
  if (AUDIO_EXT.has(ext)) return 'audio'
  if (IMAGE_EXT.has(ext)) return 'image'
  if (ARCHIVE_EXT.has(ext)) return 'archive'
  if (DOCUMENT_EXT.has(ext)) return 'document'
  return 'file'
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

function nameFromUrl(url: string): string | null {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    if (!last) return null
    try {
      return decodeURIComponent(last).trim() || null
    } catch {
      return last
    }
  } catch {
    return null
  }
}

interface HeaderBlock {
  status: number
  headers: Map<string, string>
}

function headerBlocks(text: string): HeaderBlock[] {
  const blocks: HeaderBlock[] = []
  for (const line of text.split(/\r?\n/)) {
    const start = /^HTTP\/[\d.]+\s+(\d{3})/.exec(line)
    if (start) {
      blocks.push({ status: Number(start[1]), headers: new Map() })
      continue
    }
    const header = /^([\w-]+):\s*(.*)$/.exec(line)
    if (header && blocks.length > 0) {
      blocks[blocks.length - 1].headers.set(header[1].toLowerCase(), header[2].trim())
    }
  }
  return blocks
}

/** Facts in curl's output for `linkProbeArgs(url)`. */
export function parseLinkProbe(url: string, output: string): LinkInfo {
  const markAt = output.lastIndexOf(MARK)
  const headerText = markAt >= 0 ? output.slice(0, markAt) : output
  const trailer = markAt >= 0 ? output.slice(markAt + MARK.length).split(/\r?\n/)[0] : ''
  const sep = trailer.indexOf('|')
  const code = Number(sep >= 0 ? trailer.slice(0, sep) : trailer)
  const effective = sep >= 0 ? trailer.slice(sep + 1).trim() : ''
  const finalUrl = effective || url

  const blocks = headerBlocks(headerText)
  const last = blocks.at(-1)
  const status = code > 0 ? code : (last?.status ?? null)
  const h = last?.headers ?? new Map<string, string>()

  const hosts: string[] = []
  const addHost = (host: string | null): void => {
    if (host && hosts.at(-1) !== host) hosts.push(host)
  }
  addHost(hostOf(url))
  let current = url
  for (const block of blocks) {
    const location = block.headers.get('location')
    if (!location) continue
    try {
      current = new URL(location, current).href
      addHost(hostOf(current))
    } catch {
      // Unreadable location: the final url still names the last host.
    }
  }
  addHost(hostOf(finalUrl))

  let size: number | null = null
  if (status === 206) {
    const total = /\/(\d+)\s*$/.exec(h.get('content-range') ?? '')
    size = total ? Number(total[1]) : null
  } else if (status !== null && status >= 200 && status < 300) {
    const length = Number(h.get('content-length'))
    size = Number.isFinite(length) && length > 0 ? length : null
  }

  const contentType = h.get('content-type')?.split(';')[0].trim().toLowerCase() || null
  const fromServer = parseContentDisposition(h.get('content-disposition') ?? '')
  const fileName = fromServer ?? nameFromUrl(finalUrl) ?? nameFromUrl(url)
  const modified = h.get('last-modified')
  const modifiedMs = modified ? Date.parse(modified) : NaN

  return {
    url,
    finalUrl,
    status,
    size,
    contentType,
    fileName,
    fileNameFromServer: fromServer !== null,
    lastModified: Number.isFinite(modifiedMs) ? new Date(modifiedMs).toISOString() : null,
    resumable: status === 206,
    server: h.get('server') || null,
    hosts,
    kind: linkKind(contentType, fileName),
  }
}

export function mediaProbeArgs(url: string): string[] {
  return [
    '-v',
    'error',
    '-protocol_whitelist',
    MEDIA_PROTOCOLS,
    '-rw_timeout',
    String(MEDIA_RW_TIMEOUT_US),
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    url,
  ]
}

/** One frame at `seekSec` (0 for a picture or a cover), at most 640 px wide, as jpeg. */
export function thumbnailArgs(url: string, outPath: string, seekSec: number): string[] {
  return [
    '-v',
    'error',
    '-protocol_whitelist',
    MEDIA_PROTOCOLS,
    '-rw_timeout',
    String(MEDIA_RW_TIMEOUT_US),
    '-ss',
    String(Math.max(0, Math.round(seekSec))),
    '-i',
    url,
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${THUMB_MAX_WIDTH},iw)':-2`,
    '-q:v',
    '4',
    '-y',
    outPath,
  ]
}

/** Where a thumbnail is taken: a tenth in, at most 30 s (the opening is often black). */
export function thumbnailSeek(kind: LinkKind, durationSec: number | null): number {
  if (kind !== 'video' || !durationSec || durationSec < 2) return 0
  return Math.min(30, durationSec * 0.1)
}

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  channels?: number
  disposition?: { attached_pic?: number }
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}

export function parseMediaProbe(json: string): MediaInfo | null {
  let data: { streams?: FfprobeStream[]; format?: Record<string, unknown> }
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const streams = Array.isArray(data.streams) ? data.streams : []
  // A cover picture is a "video" stream too; it is not the file's video.
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const picture = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  const format = data.format ?? {}
  const sized = video ?? (audio ? undefined : picture)
  return {
    durationSec: num(format.duration),
    width: num(sized?.width),
    height: num(sized?.height),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    audioChannels: num(audio?.channels),
    bitRate: num(format.bit_rate),
    container: typeof format.format_long_name === 'string' ? format.format_long_name : null,
  }
}

/** 0:06, 12:34, 1:02:03 */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Bytes free from `df -B1 --output=avail <dir>`. */
export function parseDfAvail(output: string): number | null {
  const value = output
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^\d+$/.test(l))
  return value ? Number(value) : null
}
