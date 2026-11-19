import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

export interface AngrysearchItem {
  id: string
  title: string
  subtitle: string
  value: string
  isDir: boolean
}

export interface SearchPayload {
  query?: string
  regex?: boolean
}

export interface SearchResult {
  items: AngrysearchItem[]
}

export interface DbStatus {
  isUpdating: boolean
  lastUpdate: string | null
  exists: boolean
}

export interface DbRow {
  path: string
  directory: string | number
}

export interface PreviewRequest {
  path: string
  /** Load an image that is over the normal size cap. */
  force?: boolean
}

export interface PreviewDirEntry {
  name: string
  isDir: boolean
}

interface PreviewBase {
  path: string
  size: number
  mtimeMs: number
}

export type PreviewUnavailableReason =
  | 'tooLarge'
  | 'binary'
  | 'unsupported'
  | 'unreadable'
  /** `pdftoppm` failed, timed out or is not installed. */
  | 'pdfFailed'

/** What the details panel shows for the selected result. */
export type FilePreview =
  | { path: string; kind: 'missing' }
  | (PreviewBase & { kind: 'image'; dataUrl: string })
  /** First page rendered to PNG; `pages` is absent when `pdfinfo` could not tell. */
  | (PreviewBase & { kind: 'pdf'; dataUrl: string; pages?: number })
  | (PreviewBase & { kind: 'text'; text: string; truncated: boolean; language: string })
  | (PreviewBase & { kind: 'dir'; entries: PreviewDirEntry[]; total: number })
  | (PreviewBase & {
      kind: 'none'
      reason: PreviewUnavailableReason
      isDir: boolean
      /** Retrying with `force: true` would load it (an image between the normal and hard caps). */
      forceable: boolean
    })

export interface IpcChannels extends IpcChannelMap {
  search: { input: SearchPayload; output: SearchResult }
  getStatus: { input: void; output: DbStatus }
  updateDatabase: { input: void; output: boolean }
  openFile: { input: string; output: boolean }
  openLocation: { input: string; output: boolean }
  preview: { input: PreviewRequest; output: FilePreview }
}
