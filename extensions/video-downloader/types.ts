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

export interface VideoMetadata {
  title: string
  thumbnail: string | null
  duration: number | null
  uploader: string | null
  formats: VideoFormat[]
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
  /** Base name (title); sanitized, never overwrites an existing file. */
  fileName?: string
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
  'audioUrl' | 'audioOnly' | 'formatId' | 'fileName'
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
