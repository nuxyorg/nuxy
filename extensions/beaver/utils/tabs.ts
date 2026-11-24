/** Tab/media state of the Beaver backend. Disk snapshots omit cookies and headers. */
import type {
  AudioOption,
  MediaGroup,
  MediaKind,
  MediaPacket,
  MediaRowView,
  PageSubtitle,
  StoredMedia,
  StoredTab,
  TabView,
} from '../types.ts'
import { MAX_MEDIA_PER_TAB } from './packet.ts'
import { previewTypeOf } from './preview.ts'

/** A tab without a packet for this long is dropped with its media and cookies. */
export const TAB_TTL_MS = 30 * 60_000

const MANIFEST_KINDS = new Set(['hls', 'dash', 'flv', 'ts'])
const MEDIA_KINDS = new Set<MediaKind>([
  'hls',
  'dash',
  'flv',
  'ts',
  'video',
  'audio',
  'image',
  'subtitle',
])

/** Disk shape: same as memory, but cookies/headers are never written. */
export interface PersistedMedia extends Omit<StoredMedia, 'cookie' | 'headers'> {
  cookie: null
  headers: Record<string, never>
}

export interface PersistedTab {
  id: number
  url: string | null
  title: string
  browser: string
  lastSeen: number
  media: PersistedMedia[]
}

function hostOf(url: string | null): string {
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function fileOf(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
    return decodeURIComponent(last)
  } catch {
    return ''
  }
}

function quality(m: StoredMedia): string | null {
  if (m.height) return `${m.height}p`
  return m.group?.label ?? null
}

/** Direct file: not a stream manifest, so yt-dlp needs no format choice. */
export function isDirect(m: Pick<StoredMedia, 'kind' | 'url'>): boolean {
  if (MANIFEST_KINDS.has(m.kind)) return false
  return !/\.(m3u8|mpd)(?:$|\?)/i.test(m.url)
}

export class TabStore {
  private readonly tabs = new Map<number, StoredTab>()

  get tabCount(): number {
    return this.tabs.size
  }

  mediaCount(tabId: number): number {
    return this.tabs.get(tabId)?.media.size ?? 0
  }

  get(tabId: number, mediaId: string): StoredMedia | undefined {
    return this.tabs.get(tabId)?.media.get(mediaId)
  }

  tab(tabId: number): StoredTab | undefined {
    return this.tabs.get(tabId)
  }

  applyMedia(packet: MediaPacket, now: number): void {
    let tab = this.tabs.get(packet.tab.id)
    if (!tab) {
      tab = {
        id: packet.tab.id,
        url: null,
        title: '',
        browser: packet.browser,
        lastSeen: now,
        media: new Map(),
      }
      this.tabs.set(tab.id, tab)
    }
    tab.url = packet.tab.url ?? tab.url
    tab.title = packet.tab.title || tab.title
    tab.browser = packet.browser
    tab.lastSeen = now

    for (const m of packet.media) {
      const prev = tab.media.get(m.id)
      tab.media.set(m.id, {
        ...m,
        // Only the cookies of this very packet, never from another one.
        cookie: m.cookieDomain ? (packet.cookies[m.cookieDomain] ?? null) : null,
        userAgent: packet.userAgent,
        addedAt: prev?.addedAt ?? now,
        updatedAt: now,
        started: prev?.started ?? false,
      })
    }
    while (tab.media.size > MAX_MEDIA_PER_TAB) {
      const oldest = tab.media.keys().next().value as string
      tab.media.delete(oldest)
    }
  }

  /** The tab's subtitle files (not stream playlists), named by their group label or file. */
  pageSubtitles(tabId: number): PageSubtitle[] {
    const tab = this.tabs.get(tabId)
    if (!tab) return []
    return [...tab.media.values()]
      .filter((m) => m.kind === 'subtitle' && isDirect(m))
      .map((m) => ({ mediaId: m.id, name: m.group?.label || fileOf(m.url) || m.id }))
  }

  closeTab(tabId: number): void {
    this.tabs.delete(tabId)
  }

  remove(tabId: number, mediaId: string): boolean {
    return this.tabs.get(tabId)?.media.delete(mediaId) ?? false
  }

  markStarted(tabId: number, mediaId: string): void {
    const m = this.get(tabId, mediaId)
    if (m) m.started = true
  }

  clear(): void {
    this.tabs.clear()
  }

  /** JSON-safe copy for `core.storage` — cookies and headers stripped. */
  snapshot(): PersistedTab[] {
    return [...this.tabs.values()].map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      browser: tab.browser,
      lastSeen: tab.lastSeen,
      media: [...tab.media.values()].map((m) => ({
        ...m,
        cookie: null,
        headers: {},
      })),
    }))
  }

  /**
   * Replaces in-memory state from a previous {@link snapshot}. Expired tabs are
   * dropped. Returns how many tabs were kept. Junk input is ignored.
   */
  restore(raw: unknown, now: number): number {
    this.tabs.clear()
    if (!Array.isArray(raw)) return 0
    for (const entry of raw) {
      const tab = parsePersistedTab(entry)
      if (!tab) continue
      if (now - tab.lastSeen > TAB_TTL_MS) continue
      this.tabs.set(tab.id, tab)
    }
    return this.tabs.size
  }

  /** Drops tabs idle for longer than {@link TAB_TTL_MS}; returns how many. */
  sweep(now: number): number {
    let dropped = 0
    for (const [id, tab] of this.tabs) {
      if (now - tab.lastSeen > TAB_TTL_MS) {
        this.tabs.delete(id)
        dropped++
      }
    }
    return dropped
  }

  /** Frontend view: tabs (newest first) and their rows, without any secret. */
  view(): TabView[] {
    return [...this.tabs.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map((tab) => ({
        id: tab.id,
        title: tab.title,
        host: hostOf(tab.url),
        browser: tab.browser,
        lastSeen: tab.lastSeen,
        rows: this.rows(tab),
      }))
  }

  private rows(tab: StoredTab): MediaRowView[] {
    const all = [...tab.media.values()]
    const variants = new Map<string, number>()
    const subtitles = new Map<string, number>()
    const folded = new Set<string>()
    for (const m of all) {
      const g = m.group
      if (!g || g.role === 'master') continue
      if (!g.masterId || !tab.media.has(g.masterId)) continue
      folded.add(m.id)
      if (g.role === 'variant') variants.set(g.masterId, (variants.get(g.masterId) ?? 0) + 1)
      if (g.role === 'subtitle') subtitles.set(g.masterId, (subtitles.get(g.masterId) ?? 0) + 1)
    }
    return all
      .filter((m) => !folded.has(m.id))
      .map((m) => ({
        id: m.id,
        kind: m.kind,
        // The page title is already the tab's name; repeating it on every row says nothing.
        title: m.title && m.title !== tab.title ? m.title : '',
        host: hostOf(m.url),
        file: fileOf(m.url),
        quality: quality(m),
        size: m.size,
        duration: m.duration,
        isLive: m.isLive,
        direct: isDirect(m),
        started: m.started,
        variants: variants.get(m.id) ?? 0,
        subtitles: subtitles.get(m.id) ?? 0,
        audioTracks: m.audioOptions.map((o) => o.label),
        hasSeparateAudio: m.audioUrl !== null,
        preview: previewTypeOf(m),
      }))
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function parseGroup(raw: unknown): MediaGroup | null {
  if (!isRecord(raw)) return null
  const role = raw.role
  if (role !== 'master' && role !== 'variant' && role !== 'audio' && role !== 'subtitle') {
    return null
  }
  const id = asString(raw.id)
  if (!id) return null
  return {
    id,
    role,
    label: asString(raw.label),
    masterId: asString(raw.masterId),
    bandwidth: asNumber(raw.bandwidth),
  }
}

function parseAudioOption(raw: unknown): AudioOption | null {
  if (!isRecord(raw)) return null
  const url = asString(raw.url)
  const label = asString(raw.label)
  if (!url || label === null) return null
  return { url, label }
}

function parsePersistedMedia(raw: unknown): StoredMedia | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id)
  const kind = raw.kind
  const url = asString(raw.url)
  if (!id || !url || typeof kind !== 'string' || !MEDIA_KINDS.has(kind as MediaKind)) return null
  const audioOptions = Array.isArray(raw.audioOptions)
    ? raw.audioOptions.flatMap((o) => {
        const parsed = parseAudioOption(o)
        return parsed ? [parsed] : []
      })
    : []
  return {
    id,
    kind: kind as MediaKind,
    url,
    audioUrl: asString(raw.audioUrl),
    audioOptions,
    mime: asString(raw.mime),
    size: asNumber(raw.size),
    width: asNumber(raw.width),
    height: asNumber(raw.height),
    duration: asNumber(raw.duration),
    title: asString(raw.title),
    isLive: raw.isLive === true,
    group: parseGroup(raw.group),
    coverUrl: asString(raw.coverUrl),
    referer: asString(raw.referer),
    origin: asString(raw.origin),
    headers: {},
    cookieDomain: asString(raw.cookieDomain),
    cookie: null,
    userAgent: asString(raw.userAgent),
    addedAt: asNumber(raw.addedAt) ?? 0,
    updatedAt: asNumber(raw.updatedAt) ?? 0,
    started: raw.started === true,
  }
}

function parsePersistedTab(raw: unknown): StoredTab | null {
  if (!isRecord(raw)) return null
  const id = asNumber(raw.id)
  const lastSeen = asNumber(raw.lastSeen)
  const title = asString(raw.title)
  const browser = asString(raw.browser)
  if (id === null || lastSeen === null || title === null || browser === null) return null
  if (!Array.isArray(raw.media)) return null
  const media = new Map<string, StoredMedia>()
  for (const entry of raw.media) {
    const m = parsePersistedMedia(entry)
    if (m) media.set(m.id, m)
  }
  return {
    id,
    url: asString(raw.url),
    title,
    browser,
    lastSeen,
    media,
  }
}
