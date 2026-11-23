import type { IpcChannelMap } from '@nuxyorg/extension-sdk'
import type { AddDefaults, Engine } from './utils/add-form.ts'
import type { LinkInfo } from './utils/link-probe.ts'
import type { MediaPreview } from './utils/link-service.ts'

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

/**
 * Identifies a download item owned by another extension (e.g. video-downloader).
 * When present, the underlying transfer process is managed by `extensionId`'s
 * backend — download-manager only mirrors its state and proxies pause/resume/
 * cancel back to the owner via `core.extensions.invoke`.
 */
export interface DownloadSource {
  extensionId: string
  jobId: string
}

/**
 * Linked downloads: one `output` (the file that stays) and the `part`s its
 * owner downloads and merges into it. Parts are removed by the owner once
 * merged; removing any item of a group removes the whole group.
 */
export interface DownloadGroupInfo {
  id: string
  role: 'output' | 'part'
  /** Part description, e.g. "audio · Turkish". */
  label?: string
}

export interface DownloadItem {
  id: string
  url: string
  fileName: string
  filePath: string
  status: DownloadStatus
  bytesDownloaded: number
  totalBytes: number | null
  speedBps: number
  error: string | null
  createdAt: string
  updatedAt: string
  source?: DownloadSource
  thumbnail: string | null
  group?: DownloadGroupInfo
  /** Set by the owner while it merges the parts (status stays `downloading`). */
  phase?: 'merging' | null
  /** Program that downloads it (absent: curl, for items saved before the choice existed). */
  engine?: Engine
  /** Connections aria2c opens for it. */
  connections?: number
}

export interface AddDownloadPayload {
  url: string
  fileName?: string
  /** Destination folder, `~/…` or absolute (default: the `downloadDir` setting). */
  dir?: string
  /** Default: curl. */
  engine?: Engine
  /** Connections for aria2c (1–16). */
  connections?: number
  /** Size found by the form's link probe (shows a percentage from the start). */
  totalBytes?: number | null
}

/** Last choices of the new-download form (storage `add-choices.json`). */
export interface AddChoices {
  engine: Engine
  connections: number
  /** Folders downloaded to, most recent first. */
  recentDirs: string[]
}

export interface DownloadIdPayload {
  id: string
}

export interface RegisterExternalPayload {
  extensionId: string
  jobId: string
  url: string
  fileName: string
  filePath?: string | null
  totalBytes?: number | null
  thumbnail?: string | null
  /** Links this item to others of the same owner (see {@link DownloadGroupInfo}). */
  groupId?: string
  role?: 'output' | 'part'
  label?: string
}

export interface UpdateExternalPayload {
  extensionId: string
  jobId: string
  status?: DownloadStatus
  bytesDownloaded?: number
  totalBytes?: number | null
  speedBps?: number
  error?: string | null
  filePath?: string | null
  phase?: 'merging' | null
}

export interface RemoveExternalPayload {
  extensionId: string
  jobId: string
}

export interface IpcChannels extends IpcChannelMap {
  list: { input: void; output: DownloadItem[] }
  add: { input: AddDownloadPayload; output: DownloadItem }
  addDefaults: { input: void; output: AddDefaults }
  probeLink: { input: { url: string }; output: LinkInfo }
  probeMedia: { input: { url: string }; output: MediaPreview }
  freeSpace: { input: { dir: string }; output: number | null }
  pause: { input: DownloadIdPayload; output: void }
  resume: { input: DownloadIdPayload; output: void }
  cancel: { input: DownloadIdPayload; output: void }
  remove: { input: DownloadIdPayload; output: void }
  registerExternal: { input: RegisterExternalPayload; output: DownloadItem }
  updateExternal: { input: UpdateExternalPayload; output: void }
  removeExternal: { input: RemoveExternalPayload; output: void }
  removeGroup: { input: DownloadIdPayload; output: void }
}

/** A download opened by a deeplink, waiting for the user to confirm it in the tool. */
export interface PendingDownload {
  url: string
  fileName?: string
}
