// cspell:words multistreams dfxp ttml muxes muxing matroska
/**
 * Pure building blocks of `downloadMedia`: payload validation, the secret
 * files handed to yt-dlp (cookies, config) and the argv of each step.
 * Cookie and header values only ever go into those files, never into argv.
 */
import type { DownloadMediaPayload } from '../types.ts'

export interface MediaRequest {
  url: string
  audioUrl?: string
  audioOnly?: boolean
  formatId?: string
  /** yt-dlp subtitle languages to embed (keys of its `subtitles`); output becomes mkv. */
  subtitleLangs?: string[]
  /** Subtitle files found on the page (not in the stream): downloaded and muxed in; output mkv. */
  subtitleUrls?: SubtitleUrl[]
  /** Display names for parts in Download Manager, by format id or subtitle language. */
  partLabels?: Record<string, string>
  fileName?: string
  /** Shown in Download Manager: an image data URL or an http(s) URL. */
  thumbnail?: string
  referer?: string
  origin?: string
  userAgent?: string
  headers: Record<string, string>
  cookies?: string
  cookieDomain?: string
}

export interface SubtitleUrl {
  url: string
  lang?: string
  name?: string
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const DOMAIN_RE = /^(?=.{1,253}$)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/
export const FORMAT_ID_RE = /^[A-Za-z0-9_.+\-/*[\]<>=!?:,]+$/
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/
/** Never forwarded: set by yt-dlp itself, browser-internal, or our own legacy markers. */
const DROPPED_HEADERS = new Set(['cookie', 'host', 'content-length', 'range', 'connection'])
const AUDIO_URL_RE = /\/audio([._/-]|$)/i
const MAX_BASE_LENGTH = 150
const MAX_THUMBNAIL_LENGTH = 700_000
const MAX_SUBTITLE_LANGS = 50
const MAX_SUBTITLE_URLS = 20
const MAX_PART_LABELS = 100
const SUBTITLE_EXT_RE = /^(?:vtt|srt|ass|ssa|ttml|dfxp|sbv|json3|srv[123])$/i
const DATA_IMAGE_RE = /^data:image\/(?:jpeg|png|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/

function isHttp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  try {
    const u = new URL(value)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0
  } catch {
    return false
  }
}

function isThumbnail(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_THUMBNAIL_LENGTH) return false
  return DATA_IMAGE_RE.test(value) || (value.length <= 4096 && isHttp(value))
}

/** Subtitle languages: a short list of short names, no comma (yt-dlp's list separator). */
function isSubtitleLangs(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_SUBTITLE_LANGS &&
    value.every((v) => isSafeText(v, 100) && v.length > 0 && !v.includes(','))
  )
}

function isShortText(value: unknown): value is string {
  return isSafeText(value, 100) && value.length > 0
}

function isSubtitleUrls(value: unknown): value is SubtitleUrl[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_SUBTITLE_URLS &&
    value.every(
      (v) =>
        !!v &&
        typeof v === 'object' &&
        isHttp((v as SubtitleUrl).url) &&
        ((v as SubtitleUrl).lang == null || isShortText((v as SubtitleUrl).lang)) &&
        ((v as SubtitleUrl).name == null || isShortText((v as SubtitleUrl).name))
    )
  )
}

function isPartLabels(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return (
    entries.length <= MAX_PART_LABELS && entries.every(([k, v]) => isShortText(k) && isShortText(v))
  )
}

/** `--sub-langs` treats each entry as a regex (and a leading `-` as "exclude"): match it literally. */
function escapeSubLang(lang: string): string {
  return lang.replace(/[\\^$.*+?()[\]{}|-]/g, '\\$&')
}

function isSafeText(value: unknown, max = 4096): value is string {
  return typeof value === 'string' && value.length <= max && !CONTROL_RE.test(value)
}

function isDroppedHeader(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    DROPPED_HEADERS.has(lower) ||
    lower.startsWith('sec-') ||
    lower.startsWith(':') ||
    lower.startsWith('x-flowpick-')
  )
}

/** Validates an untrusted `downloadMedia` payload. */
export function validateMediaPayload(payload: unknown): Validation<MediaRequest> {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'payload' }
  const p = payload as DownloadMediaPayload & Record<string, unknown>
  if (!isHttp(p.url)) return { ok: false, error: 'url' }
  if (p.audioUrl != null && !isHttp(p.audioUrl)) return { ok: false, error: 'audioUrl' }
  if (p.referer != null && !isHttp(p.referer)) return { ok: false, error: 'referer' }
  if (p.origin != null && !isHttp(p.origin)) return { ok: false, error: 'origin' }
  if (p.userAgent != null && !isSafeText(p.userAgent, 1024))
    return { ok: false, error: 'userAgent' }
  if (p.fileName != null && !isSafeText(p.fileName, 1024)) return { ok: false, error: 'fileName' }
  if (p.subtitleLangs != null && !isSubtitleLangs(p.subtitleLangs)) {
    return { ok: false, error: 'subtitleLangs' }
  }
  if (p.subtitleUrls != null && !isSubtitleUrls(p.subtitleUrls)) {
    return { ok: false, error: 'subtitleUrls' }
  }
  if (p.partLabels != null && !isPartLabels(p.partLabels)) {
    return { ok: false, error: 'partLabels' }
  }
  if (p.thumbnail != null && !isThumbnail(p.thumbnail)) return { ok: false, error: 'thumbnail' }
  if (p.audioOnly != null && typeof p.audioOnly !== 'boolean')
    return { ok: false, error: 'audioOnly' }
  if (
    p.formatId != null &&
    (typeof p.formatId !== 'string' ||
      p.formatId.length > 200 ||
      p.formatId.startsWith('-') ||
      !FORMAT_ID_RE.test(p.formatId))
  ) {
    return { ok: false, error: 'formatId' }
  }

  const headers: Record<string, string> = {}
  if (p.headers != null) {
    if (typeof p.headers !== 'object' || Array.isArray(p.headers)) {
      return { ok: false, error: 'headers' }
    }
    for (const [name, value] of Object.entries(p.headers as Record<string, unknown>)) {
      if (name.startsWith(':') && isSafeText(value)) continue
      if (!HEADER_NAME_RE.test(name) || !isSafeText(value, 8192)) {
        return { ok: false, error: 'headers' }
      }
      if (!isDroppedHeader(name)) headers[name] = value
    }
  }

  if (p.cookies != null) {
    if (!isSafeText(p.cookies, 32_768)) return { ok: false, error: 'cookies' }
    if (typeof p.cookieDomain !== 'string' || !DOMAIN_RE.test(p.cookieDomain)) {
      return { ok: false, error: 'cookieDomain' }
    }
  }

  return {
    ok: true,
    value: {
      url: p.url,
      audioUrl: p.audioUrl ?? undefined,
      audioOnly: p.audioOnly ?? undefined,
      formatId: p.formatId ?? undefined,
      subtitleLangs: p.subtitleLangs?.length ? [...p.subtitleLangs] : undefined,
      subtitleUrls: p.subtitleUrls?.length
        ? p.subtitleUrls.map(({ url, lang, name }) => ({
            url,
            ...(lang ? { lang } : {}),
            ...(name ? { name } : {}),
          }))
        : undefined,
      partLabels: p.partLabels ? { ...p.partLabels } : undefined,
      fileName: p.fileName ?? undefined,
      thumbnail: p.thumbnail ?? undefined,
      referer: p.referer ?? undefined,
      origin: p.origin ?? undefined,
      userAgent: p.userAgent ?? undefined,
      headers,
      cookies: p.cookies ?? undefined,
      cookieDomain: p.cookies != null ? (p.cookieDomain ?? undefined) : undefined,
    },
  }
}

/** Audio only when asked, or when the URL looks like an audio stream (legacy rule). */
export function wantsAudioOnly(req: Pick<MediaRequest, 'url' | 'audioOnly' | 'audioUrl'>): boolean {
  if (req.audioOnly) return true
  return !req.audioUrl && AUDIO_URL_RE.test(new URL(req.url).pathname)
}

/** Netscape cookies.txt for one `Cookie` header string, host-only on `domain`. */
export function buildCookiesFile(cookieHeader: string, domain: string): string {
  const lines = ['# Netscape HTTP Cookie File']
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (!name) continue
    lines.push([domain, 'FALSE', '/', 'FALSE', '0', name, value].join('\t'))
  }
  return lines.join('\n') + '\n'
}

/** Double-quoted value for a yt-dlp config file (POSIX shlex rules). */
function quote(value: string): string {
  return `"${value.replace(/[\\"$`]/g, (c) => `\\${c}`)}"`
}

/** yt-dlp config file with the request context (passed via `--config-locations`). */
export function buildConfigFile(ctx: {
  referer?: string
  origin?: string
  userAgent?: string
  headers?: Record<string, string>
}): string {
  const lines: string[] = []
  if (ctx.referer) lines.push(`--referer ${quote(ctx.referer)}`)
  if (ctx.userAgent) lines.push(`--user-agent ${quote(ctx.userAgent)}`)
  if (ctx.origin) lines.push(`--add-header ${quote(`Origin:${ctx.origin}`)}`)
  for (const [name, value] of Object.entries(ctx.headers ?? {})) {
    lines.push(`--add-header ${quote(`${name}:${value}`)}`)
  }
  return lines.length ? lines.join('\n') + '\n' : ''
}

/** A safe file base name: no separators or control characters, no leading dot or dash. */
export function sanitizeBaseName(raw: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/^[.\-\s]+/, '')
    .replace(/_+$/, '')
    .slice(0, MAX_BASE_LENGTH)
    .trim()
  return cleaned || 'video'
}

/** Audio-only files get `_audio` so they never collide with the video of the same title. */
export function outputBaseName(base: string, audioOnly: boolean): string {
  if (!audioOnly || base.endsWith('_audio')) return base
  return `${base}_audio`
}

export type MediaStep =
  | { kind: 'download'; args: string[]; role: 'main' | 'video' | 'audio' }
  | { kind: 'download'; args: string[]; role: 'subtitle'; index: number }
  | { kind: 'merge'; output: string }
  /** Muxes the downloaded page subtitles into the output (ffmpeg, stream copy). */
  | { kind: 'mux-subs'; subtitles: Array<{ lang?: string; name?: string }> }

type PlanRequest = Pick<
  MediaRequest,
  'url' | 'audioUrl' | 'audioOnly' | 'formatId' | 'subtitleLangs' | 'subtitleUrls'
>

/** Audio streams in a format id (`v+a1+a2` → 2). */
function audioStreams(formatId: string | undefined): number {
  return (formatId?.split('+').length ?? 0) - 1
}

/** Several audio streams or any subtitle go into one mkv; otherwise mp4. */
export function outputContainer(req: PlanRequest): 'mkv' | 'mp4' {
  const subs = (req.subtitleUrls?.length ?? 0) > 0
  if (req.audioUrl) return subs ? 'mkv' : 'mp4'
  return audioStreams(req.formatId) > 1 || (req.subtitleLangs?.length ?? 0) > 0 || subs
    ? 'mkv'
    : 'mp4'
}

/**
 * What a downloaded file is, from its name: a subtitle by extension (key: its
 * language, or `s<i>` for a page subtitle), else a format (`.f<id>.`) — video
 * when it is the first of the format id (or the first file), audio after it.
 */
export function partKind(
  path: string,
  req: Pick<MediaRequest, 'url' | 'formatId'>,
  formatIndex: number
): { kind: 'video' | 'audio' | 'subtitle'; key: string } {
  const segments = (path.split('/').pop() ?? '').split('.')
  const ext = segments.at(-1) ?? ''
  if (segments.length >= 3 && SUBTITLE_EXT_RE.test(ext)) {
    return { kind: 'subtitle', key: segments.at(-2)! }
  }
  const id = segments.find((s) => /^f[A-Za-z0-9_-]+$/.test(s))?.slice(1) ?? ext
  const ids = req.formatId?.split('+') ?? []
  const position = ids.indexOf(id)
  const isVideo = position >= 0 ? position === 0 : formatIndex === 0
  return { kind: isVideo ? 'video' : 'audio', key: id }
}

/** argv for each yt-dlp run (and the ffmpeg merge / subtitle mux) of one `downloadMedia` job. */
export function buildMediaSteps(
  req: PlanRequest,
  ctx: {
    dir: string
    base: string
    configPath: string
    cookiesPath: string | null
    extraArgs: string[]
  }
): MediaStep[] {
  const common = [
    '--config-locations',
    ctx.configPath,
    ...(ctx.cookiesPath ? ['--cookies', ctx.cookiesPath] : []),
    '--newline',
    '--continue',
    '--no-mtime',
    '--downloader',
    'm3u8:native',
    // yt-dlp skips fragments that keep failing by default and still exits 0, so a
    // separate audio playlist can lose whole chunks and drift out of sync. Fail
    // instead (extra args come after, so they can still override this).
    '--fragment-retries',
    '30',
    '--abort-on-unavailable-fragments',
    ...ctx.extraArgs,
  ]
  const container = outputContainer(req)
  const pageSubs = wantsAudioOnly(req) ? [] : (req.subtitleUrls ?? [])
  // Page subtitle files, then one ffmpeg run that muxes them into the output.
  const subtitleSteps: MediaStep[] = pageSubs.length
    ? [
        ...pageSubs.map(
          (sub, index): MediaStep => ({
            kind: 'download',
            role: 'subtitle',
            index,
            args: [...common, '-o', `${ctx.dir}/${ctx.base}.s${index}.%(ext)s`, '--', sub.url],
          })
        ),
        {
          kind: 'mux-subs',
          subtitles: pageSubs.map(({ lang, name }) => ({
            ...(lang ? { lang } : {}),
            ...(name ? { name } : {}),
          })),
        },
      ]
    : []

  if (req.audioUrl) {
    return [
      {
        kind: 'download',
        role: 'video',
        args: [
          ...common,
          ...(req.formatId ? ['-f', req.formatId] : []),
          '-o',
          `${ctx.dir}/${ctx.base}.v.%(ext)s`,
          '--',
          req.url,
        ],
      },
      {
        kind: 'download',
        role: 'audio',
        args: [...common, '-o', `${ctx.dir}/${ctx.base}.a.%(ext)s`, '--', req.audioUrl],
      },
      { kind: 'merge', output: `${ctx.dir}/${ctx.base}.${container}` },
      ...subtitleSteps,
    ]
  }

  if (wantsAudioOnly(req)) {
    return [
      {
        kind: 'download',
        role: 'main',
        args: [...common, '-f', 'ba/b', '-o', `${ctx.dir}/${ctx.base}.%(ext)s`, '--', req.url],
      },
    ]
  }

  const subs = req.subtitleLangs ?? []
  return [
    {
      kind: 'download',
      role: 'main',
      args: [
        ...common,
        '-f',
        req.formatId ?? 'bv*+ba/b',
        ...(audioStreams(req.formatId) > 1 ? ['--audio-multistreams'] : []),
        ...(subs.length
          ? // --embed-subs downloads them itself and deletes the files once embedded
            // (--write-subs would keep them next to the video).
            [`--sub-langs=${subs.map(escapeSubLang).join(',')}`, '--embed-subs']
          : []),
        '--merge-output-format',
        container,
        '-o',
        `${ctx.dir}/${ctx.base}.%(ext)s`,
        '--',
        req.url,
      ],
    },
    ...subtitleSteps,
  ]
}
