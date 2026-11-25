import type { MediaFamily, TargetFormat } from './utils/formats.ts'

export interface InputInfo {
  /** Primary path (first / focused page). */
  path: string
  /** All pages / files in the current batch (length ≥ 1). */
  paths: string[]
  /** Cache preview URLs aligned with `paths` (images only). */
  thumbs: string[]
  name: string
  family: MediaFamily
  ext: string
  size: number | null
  /** True when the path was written from a clipboard image (not a real file copy). */
  fromClipboardImage: boolean
  targets: TargetFormat[]
}

export interface PreviewMetaRow {
  id: string
  labelKey: string
  value: string
}

export type FilePreview =
  | {
      kind: 'image'
      name: string
      family: MediaFamily
      ext: string
      size: number | null
      url: string
      mime: string
      meta: PreviewMetaRow[]
    }
  | {
      kind: 'text'
      name: string
      family: MediaFamily
      ext: string
      size: number | null
      text: string
      truncated: boolean
      meta: PreviewMetaRow[]
    }
  | {
      kind: 'icon'
      name: string
      family: MediaFamily
      ext: string
      size: number | null
      icon: string
      meta: PreviewMetaRow[]
      hintKey?: string
    }
  | {
      kind: 'missing'
      name: string
      family: MediaFamily
      ext: string
      size: null
      meta: PreviewMetaRow[]
    }

export type ResolveStatus = 'ok' | 'empty' | 'missing-file' | 'error'

export interface ResolveResult {
  status: ResolveStatus
  input?: InputInfo
  preview?: FilePreview
  error?: string
}

export type ConvertStatus = 'ok' | 'missing' | 'unsupported' | 'error'

export interface MissingBinary {
  program: string
  packages: string[]
}

export interface ConvertResult {
  status: ConvertStatus
  /** Primary output (zip / combine / first of N→N). */
  outputPath?: string
  /** All outputs when mode is `each` (N→N). */
  outputPaths?: string[]
  /** Preview of the output when conversion succeeds. */
  preview?: FilePreview
  missing?: MissingBinary
  error?: string
}

export interface ConvertPayload {
  path: string
  /** When set (2+ images), combine into one multi-page / animated output. */
  paths?: string[]
  targetId: string
  /** When true (clipboard image), write under Downloads instead of beside the cache file. */
  fromClipboardImage?: boolean
}

export interface RevealPayload {
  path: string
}

export interface CopyResultPayload {
  path: string
  /** `files` uses writeFiles; `image` uses writeImage; `path` uses writeText. */
  mode: 'files' | 'image' | 'path'
}
