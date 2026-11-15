/** Schema checks for decrypted Beaver packets. Anything unexpected rejects the packet. */
import type {
  AudioOption,
  GroupRole,
  MediaGroup,
  MediaKind,
  MediaPacket,
  PacketMedia,
  TabClosedPacket,
} from '../types.ts'

export const MAX_MEDIA_PER_TAB = 500
const KINDS = new Set<MediaKind>([
  'hls',
  'dash',
  'flv',
  'ts',
  'video',
  'audio',
  'image',
  'subtitle',
])
const ROLES = new Set<GroupRole>(['master', 'variant', 'audio', 'subtitle'])
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const DOMAIN_RE = /^(?=.{1,253}$)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/

class Invalid extends Error {}

function fail(what: string): never {
  throw new Invalid(what)
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function text(v: unknown, what: string, max: number): string {
  if (typeof v !== 'string' || v.length > max || CONTROL_RE.test(v)) fail(what)
  return v
}

function optText(v: unknown, what: string, max: number): string | null {
  return v == null ? null : text(v, what, max)
}

function httpUrl(v: unknown, what: string): string {
  const s = text(v, what, 8192)
  let u: URL
  try {
    u = new URL(s)
  } catch {
    fail(what)
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) fail(what)
  return s
}

function optHttpUrl(v: unknown, what: string): string | null {
  return v == null ? null : httpUrl(v, what)
}

function optNumber(v: unknown, what: string): number | null {
  if (v == null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail(what)
  return v
}

function header(name: string, value: unknown): string {
  if (!HEADER_NAME_RE.test(name)) fail('header name')
  return text(value, 'header value', 8192)
}

function parseGroup(v: unknown): MediaGroup | null {
  if (v == null) return null
  if (!isObject(v)) fail('group')
  const role = v.role as GroupRole
  if (!ROLES.has(role)) fail('group role')
  return {
    id: text(v.id, 'group id', 128),
    role,
    label: optText(v.label, 'group label', 200),
    masterId: optText(v.masterId, 'group masterId', 128),
    bandwidth: optNumber(v.bandwidth, 'group bandwidth'),
  }
}

function parseAudioOptions(v: unknown): AudioOption[] {
  if (v == null) return []
  if (!Array.isArray(v) || v.length > 20) fail('audioOptions')
  return v.map((o) => {
    if (!isObject(o)) fail('audio option')
    return {
      url: httpUrl(o.url, 'audio option url'),
      label: text(o.label ?? '', 'audio label', 200),
    }
  })
}

function parseMedia(v: unknown, cookies: Record<string, string>): PacketMedia {
  if (!isObject(v)) fail('media item')
  const kind = v.kind as MediaKind
  if (!KINDS.has(kind)) fail('kind')
  const headers: Record<string, string> = {}
  if (v.headers != null) {
    if (!isObject(v.headers)) fail('headers')
    const entries = Object.entries(v.headers)
    if (entries.length > 50) fail('headers')
    for (const [name, value] of entries) headers[name] = header(name, value)
  }
  const cookieDomain = optText(v.cookieDomain, 'cookieDomain', 253)
  if (cookieDomain !== null && !(cookieDomain in cookies)) fail('cookieDomain not in packet')
  return {
    id: text(v.id, 'id', 128),
    kind,
    url: httpUrl(v.url, 'url'),
    audioUrl: optHttpUrl(v.audioUrl, 'audioUrl'),
    audioOptions: parseAudioOptions(v.audioOptions),
    mime: optText(v.mime, 'mime', 200),
    size: optNumber(v.size, 'size'),
    width: optNumber(v.width, 'width'),
    height: optNumber(v.height, 'height'),
    duration: optNumber(v.duration, 'duration'),
    title: optText(v.title, 'title', 1000),
    isLive: v.isLive === true,
    group: parseGroup(v.group),
    coverUrl: optHttpUrl(v.coverUrl, 'coverUrl'),
    referer: optHttpUrl(v.referer, 'referer'),
    origin: optHttpUrl(v.origin, 'origin'),
    headers,
    cookieDomain,
  }
}

function parseHead(v: unknown): { ts: number; tab: Record<string, unknown> } {
  if (!isObject(v)) fail('packet')
  if (v.v !== 1) fail('version')
  if (typeof v.ts !== 'number' || !Number.isFinite(v.ts)) fail('ts')
  if (!isObject(v.tab)) fail('tab')
  const id = v.tab.id
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) fail('tab id')
  return { ts: v.ts, tab: v.tab }
}

export type Parsed<T> = { ok: true; packet: T } | { ok: false; error: string }

function run<T>(fn: () => T): Parsed<T> {
  try {
    return { ok: true, packet: fn() }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}

export function parseMediaPacket(v: unknown): Parsed<MediaPacket> {
  return run(() => {
    const { ts, tab } = parseHead(v)
    const p = v as Record<string, unknown>
    const cookies: Record<string, string> = {}
    if (p.cookies != null) {
      if (!isObject(p.cookies)) fail('cookies')
      const entries = Object.entries(p.cookies)
      if (entries.length > 50) fail('cookies')
      for (const [domain, value] of entries) {
        if (!DOMAIN_RE.test(domain)) fail('cookie domain')
        cookies[domain] = text(value, 'cookie', 32_768)
      }
    }
    if (!Array.isArray(p.media) || p.media.length > MAX_MEDIA_PER_TAB) fail('media')
    return {
      v: 1 as const,
      ts,
      browser: text(p.browser ?? 'unknown', 'browser', 32),
      tab: {
        id: tab.id as number,
        url: optHttpUrl(tab.url, 'tab url'),
        title: text(tab.title ?? '', 'tab title', 1000),
      },
      userAgent: optText(p.userAgent, 'userAgent', 1024),
      cookies,
      media: p.media.map((m) => parseMedia(m, cookies)),
    }
  })
}

export function parseTabClosedPacket(v: unknown): Parsed<TabClosedPacket> {
  return run(() => {
    const { ts, tab } = parseHead(v)
    return { v: 1 as const, ts, tab: { id: tab.id as number } }
  })
}
