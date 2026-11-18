import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

export type MediaKind = 'hls' | 'dash' | 'flv' | 'ts' | 'video' | 'audio' | 'image' | 'subtitle'
export type GroupRole = 'master' | 'variant' | 'audio' | 'subtitle'

export interface MediaGroup {
  id: string
  role: GroupRole
  label: string | null
  masterId: string | null
  bandwidth: number | null
}

export interface AudioOption {
  url: string
  label: string
}

/** One media item of a `media` packet (§7.1 of the Beaver plan). */
export interface PacketMedia {
  id: string
  kind: MediaKind
  url: string
  audioUrl: string | null
  audioOptions: AudioOption[]
  mime: string | null
  size: number | null
  width: number | null
  height: number | null
  duration: number | null
  title: string | null
  isLive: boolean
  group: MediaGroup | null
  coverUrl: string | null
  referer: string | null
  origin: string | null
  headers: Record<string, string>
  cookieDomain: string | null
}

export interface MediaPacket {
  v: 1
  ts: number
  browser: string
  tab: { id: number; url: string | null; title: string }
  userAgent: string | null
  cookies: Record<string, string>
  media: PacketMedia[]
}

export interface TabClosedPacket {
  v: 1
  ts: number
  tab: { id: number }
}

/** Media as kept in backend memory: the packet item plus its own request context. */
export interface StoredMedia extends PacketMedia {
  /** Cookie header for `cookieDomain`, from the same packet only. Never leaves the backend. */
  cookie: string | null
  userAgent: string | null
  addedAt: number
  updatedAt: number
  started: boolean
}

export interface StoredTab {
  id: number
  url: string | null
  title: string
  browser: string
  lastSeen: number
  media: Map<string, StoredMedia>
}

// ── View model sent to the frontend (no cookies, headers or full URLs) ──────

export interface MediaRowView {
  id: string
  kind: MediaKind
  title: string
  host: string
  /** File name or last path segment of the URL. */
  file: string
  quality: string | null
  size: number | null
  duration: number | null
  isLive: boolean
  /** Direct file: Enter downloads without choosing a format. */
  direct: boolean
  started: boolean
  variants: number
  audioTracks: string[]
  hasSeparateAudio: boolean
  /** Subtitle renditions folded into this row (yt-dlp lists them in the format list). */
  subtitles: number
  /** What the `preview` channel returns for this row (null = nothing to show). */
  preview: PreviewType | null
}

export type PreviewType = 'image' | 'text' | 'thumbnail'

/** `preview` answer: images as `data:` URLs, text cut at a size limit. */
export interface PreviewResult {
  type: PreviewType
  data: string
  truncated: boolean
}

export interface TabView {
  id: number
  title: string
  host: string
  browser: string
  lastSeen: number
  rows: MediaRowView[]
}

export interface ListResult {
  tabs: TabView[]
  paired: boolean
  keyId: string
}

export interface PairingResult {
  keyId: string
  paired: boolean
  /** Only present when requested with `{ reveal: true }`. */
  code?: string
}

export interface FormatView {
  formatId: string
  ext: string
  resolution: string
  filesize: number | null
  note: string
  vcodec?: string
  acodec?: string
  fps?: number | null
  tbr?: number | null
  /** Frontend-only "best video + audio" entry (downloads without a format id). */
  best?: boolean
}

/**
 * A subtitle that can be embedded: one yt-dlp found (`getFormats`) or a
 * subtitle file the page loaded. `key` is `ytdlp:<lang>` or `page:<mediaId>`.
 */
export interface SubtitleView {
  key: string
  lang: string
  name: string
  ext: string
  source: 'ytdlp' | 'page'
}

/** A direct subtitle file of a tab (no URL: the backend keeps it). */
export interface PageSubtitle {
  mediaId: string
  name: string
}

export interface MediaRef {
  tabId: number
  mediaId: string
}

export interface DownloadRequest extends MediaRef {
  formatId?: string
  audioOnly?: boolean
  /** Index into the row's audio tracks; -1 = no separate audio. */
  audioTrack?: number
  /** Subtitle languages to embed (yt-dlp merges everything into one mkv). */
  subtitleLangs?: string[]
  /** Media ids of the tab's subtitle files to mux in. */
  pageSubtitles?: string[]
  /** Part names for Download Manager, by format id or subtitle language. */
  partLabels?: Record<string, string>
}

export interface IpcChannels extends IpcChannelMap {
  list: { input: void; output: ListResult }
  pairing: { input: { reveal?: boolean } | void; output: PairingResult }
  repair: { input: void; output: PairingResult }
  formats: {
    input: MediaRef
    output: { title: string; formats: FormatView[]; subtitles: SubtitleView[] }
  }
  download: { input: DownloadRequest; output: { jobId: string } }
  remove: { input: MediaRef; output: ListResult }
  mediaUrl: { input: MediaRef; output: { url: string } }
  preview: { input: MediaRef; output: PreviewResult | null }
  subtitlePreview: { input: MediaRef & { key: string }; output: PreviewResult | null }
}
