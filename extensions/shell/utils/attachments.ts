import { classifyQuery } from '@nuxyorg/core'
import type { QueryAttachment } from '@nuxyorg/core'
import type { Provider } from '../types.ts'

/** Kernel channel that stores an attachment and returns a `QueryAttachment`. */
export const ATTACHMENTS_SAVE_CHANNEL = 'attachments:save'

/** Same limit as the kernel; checked early so a huge file is never read into memory. */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

/** Chips beyond this are dropped (oldest first). */
export const MAX_ATTACHMENTS = 4

/** Id of the "Use as attachment" row offered for a typed image path. */
export const ATTACH_PATH_ITEM_ID = 'com.nuxy.shell:attach-path'

/** Where an attachment comes from; `file` is read in the renderer, the rest by the kernel. */
export type AttachSource = { file: Blob } | { path: string } | { clipboard: true }

/** The subset of `DataTransfer` the paste/drop helpers read (easy to fake in tests). */
export interface DataTransferLike {
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }> | null
  files?: ArrayLike<{ type: string; name?: string }> | null
  getData(type: string): string
}

const RASTER_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|tiff?)$/i

function isRasterMime(type: string | undefined): boolean {
  return Boolean(type?.startsWith('image/')) && type !== 'image/svg+xml'
}

function imageFromItems(data: DataTransferLike): Blob | null {
  const items = data.items ? Array.from(data.items) : []
  for (const item of items) {
    if (item.kind !== 'file' || !isRasterMime(item.type)) continue
    const f = item.getAsFile()
    if (f) return f
  }
  return null
}

function imageFromFiles(data: DataTransferLike): Blob | null {
  const files = data.files ? Array.from(data.files) : []
  const hit = files.find((f) => isRasterMime(f.type) || RASTER_EXT.test(f.name ?? ''))
  return (hit as Blob | undefined) ?? null
}

function imagePathFromUriList(data: DataTransferLike): string | null {
  const list = data.getData('text/uri-list') || ''
  for (const raw of list.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || !line.startsWith('file://')) continue
    let p: string
    try {
      p = decodeURIComponent(new URL(line).pathname)
    } catch {
      continue
    }
    if (RASTER_EXT.test(p)) return p
  }
  return null
}

function resolveImage(data: DataTransferLike): AttachSource | null {
  const fromItems = imageFromItems(data)
  if (fromItems) return { file: fromItems }
  const fromFiles = imageFromFiles(data)
  if (fromFiles) return { file: fromFiles }
  const path = imagePathFromUriList(data)
  if (path) return { path }
  return null
}

/**
 * Picks the image a paste carries, in priority order: an image item in
 * `clipboardData.items`, an image in `files`, an image file in `text/uri-list`
 * (copied in a file manager), and, when the paste has no text at all, the
 * kernel clipboard. Returns null for an ordinary text paste.
 */
export function resolvePasteAttachment(data: DataTransferLike): AttachSource | null {
  const image = resolveImage(data)
  if (image) return image
  if (!data.getData('text/plain')) return { clipboard: true }
  return null
}

/** Same as paste, without the clipboard fallback. */
export function resolveDropAttachment(data: DataTransferLike): AttachSource | null {
  return resolveImage(data)
}

/** The typed query when it is a raster image path (`classifyQuery` type 'image'), else null. */
export function imagePathFromQuery(query: string): string | null {
  const ctx = classifyQuery(query)
  if (!ctx.types.includes('path') || !ctx.types.includes('image')) return null
  if (ctx.fileExt === 'svg') return null
  return ctx.filePath?.trim() || null
}

/** True when the provider's manifest `providerAccepts` covers every attachment kind. */
export function acceptsAttachments(provider: Provider, attachments: QueryAttachment[]): boolean {
  if (attachments.length === 0) return false
  const accepts = provider.manifest?.providerAccepts
  if (!Array.isArray(accepts) || accepts.length === 0) return false
  return attachments.every((a) => accepts.includes(a.kind))
}

/** `nuxy-ext://attachments/<sha1>.<ext>`, served by the kernel from the attachment cache. */
export function attachmentThumbUrl(attachment: QueryAttachment): string {
  const name = attachment.path.split('/').pop() ?? ''
  return `nuxy-ext://attachments/${encodeURIComponent(name)}`
}

export function attachmentLabel(attachment: QueryAttachment): string {
  return `${attachment.width}×${attachment.height}`
}

/** Reads a blob into a base64 data URL (works without FileReader). */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
}

type WithAttachments = { attachments?: QueryAttachment[] }

/**
 * Hands the omnibar attachments to the active tool: sets `attachments` on the
 * tool host and on its mounted tool element (`NuxyToolElement.attachments`).
 * Called on every render and whenever the host's children change, because the
 * tool element mounts asynchronously.
 */
export function syncToolAttachments(
  host: (HTMLElement & WithAttachments) | null,
  attachments: QueryAttachment[]
): void {
  if (!host) return
  if (host.attachments !== attachments) host.attachments = attachments
  const toolEl = host.firstElementChild as (Element & WithAttachments) | null
  if (toolEl && toolEl.attachments !== attachments) toolEl.attachments = attachments
}
