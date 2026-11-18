/** In-memory tab/media state of the Beaver backend. Nothing here is ever persisted. */
import type {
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
