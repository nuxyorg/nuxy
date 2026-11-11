import type { QueryAttachment } from '@nuxyorg/core'

export type { QueryAttachment }

export interface ImagePayload {
  path: string
  mime?: string
}

export interface CopyTextPayload {
  text: string
}

export interface AskPayload {
  text?: string
}

export interface InstallPayload {
  packages: string[]
}

export interface OpenToolResult {
  toolId: string
  query: string
}

export interface HideResult {
  hide: true
}

export interface LensResult extends HideResult {
  /** True when the upload failed and lens.google.com was opened with the image on the clipboard. */
  fallback: boolean
}

export interface SaveResult extends HideResult {
  path: string
}

export type OcrResult =
  | { status: 'ok'; text: string; paragraphs: string[]; langs: string[] }
  | { status: 'missing'; packages: string[] }
  | { status: 'error'; message: string }

export interface ImageEvalItem {
  id: string
  title: string
  subtitle: string
  icon: string
  confidence: number
  execute: { channel: string; payload: unknown }
}
