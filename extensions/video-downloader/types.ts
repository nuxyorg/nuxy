import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

export interface VideoFormat {
  formatId: string
  ext: string
  resolution: string
  filesize: number | null
  note: string
  vcodec?: string
  acodec?: string
  fps?: number | null
  tbr?: number | null
}

/** A subtitle yt-dlp can download (`subtitleLangs` of `downloadMedia` takes `lang`). */
export interface SubtitleTrack {
  lang: string
  name: string
  ext: string
  /** For the calling backend (e.g. a preview); not meant for a frontend. */
  url?: string
}

export interface VideoMetadata {
  title: string
  thumbnail: string | null
  duration: number | null
  uploader: string | null
  formats: VideoFormat[]
  subtitles: SubtitleTrack[]
}

export interface VideoMetaPayload {
  title: string
  thumbnail: string | null
  duration: number | null
  uploader: string | null
}

export interface StatusPayload {
  installed: boolean
}

export interface GetFormatsPayload {
  url: string
}

export interface DownloadPayload {
  url: string
  formatId: string
  resolution: string
  metadata: VideoMetaPayload
}

/** Public `downloadMedia` payload (e.g. from Beaver): a media URL plus its request context. */
export interface DownloadMediaPayload {
  url: string
  /** Separate audio stream: downloaded on its own, then merged with ffmpeg. */
  audioUrl?: string
  audioOnly?: boolean
  formatId?: string
  /** Subtitle languages from `getFormats` to embed; the output becomes mkv. */
  subtitleLangs?: string[]
  /** Subtitle files found on the page (not in the stream), muxed in with ffmpeg; output mkv. */
  subtitleUrls?: Array<{ url: string; lang?: string; name?: string }>
  /** Part names for Download Manager, by format id or subtitle language (e.g. "Turkish"). */
  partLabels?: Record<string, string>
  /** Base name (title); sanitized, never overwrites an existing file. */
  fileName?: string
  /** Shown in Download Manager: an image data URL (≤ ~500 KB) or an http(s) URL. */
  thumbnail?: string
  referer?: string
  origin?: string
  userAgent?: string
  headers?: Record<string, string>
  /** `Cookie` header value, only sent to `cookieDomain`. */
  cookies?: string
  cookieDomain?: string
}

/** Public `getFormats` payload: the URL plus optional request context (same rules as `downloadMedia`). */
export type GetFormatsContextPayload = Omit<
  DownloadMediaPayload,
  | 'audioUrl'
  | 'audioOnly'
  | 'formatId'
  | 'fileName'
  | 'thumbnail'
  | 'subtitleLangs'
  | 'subtitleUrls'
  | 'partLabels'
>

export interface JobIdPayload {
  jobId: string
}

export type TabId = 'recommended' | 'video_audio' | 'audio_only' | 'video_only' | 'all'

export interface IpcChannels extends IpcChannelMap {
  status: { input: void; output: StatusPayload }
  getFormats: { input: GetFormatsPayload; output: VideoMetadata }
  download: { input: DownloadPayload; output: { jobId: string } }
  pause: { input: JobIdPayload; output: void }
  resume: { input: JobIdPayload; output: void }
  cancel: { input: JobIdPayload; output: void }
}
