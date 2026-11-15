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
  fileName?: string
  referer?: string
  origin?: string
  userAgent?: string
  headers: Record<string, string>
  cookies?: string
  cookieDomain?: string
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const DOMAIN_RE = /^(?=.{1,253}$)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/
const FORMAT_ID_RE = /^[A-Za-z0-9_.+\-/*[\]<>=!?:,]+$/
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/
/** Never forwarded: set by yt-dlp itself, browser-internal, or our own legacy markers. */
const DROPPED_HEADERS = new Set(['cookie', 'host', 'content-length', 'range', 'connection'])
const AUDIO_URL_RE = /\/audio([._/-]|$)/i
const MAX_BASE_LENGTH = 150

function isHttp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  try {
    const u = new URL(value)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0
  } catch {
    return false
  }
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
      fileName: p.fileName ?? undefined,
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
  | { kind: 'merge'; output: string }

/** argv for each yt-dlp run (and the final ffmpeg merge) of one `downloadMedia` job. */
export function buildMediaSteps(
  req: Pick<MediaRequest, 'url' | 'audioUrl' | 'audioOnly' | 'formatId'>,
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
    ...ctx.extraArgs,
  ]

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
      { kind: 'merge', output: `${ctx.dir}/${ctx.base}.mp4` },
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

  return [
    {
      kind: 'download',
      role: 'main',
      args: [
        ...common,
        '-f',
        req.formatId ?? 'bv*+ba/b',
        '--merge-output-format',
        'mp4',
        '-o',
        `${ctx.dir}/${ctx.base}.%(ext)s`,
        '--',
        req.url,
      ],
    },
  ]
}
