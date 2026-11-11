import { clipboard, nativeImage } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { kernelLogger } from '@nuxyorg/core'
import type { IpcResult, QueryAttachment } from '@nuxyorg/core'
import { extForMime, sniffImage } from './image-info.js'

const log = kernelLogger.child('Attachments')

/** Largest attachment accepted (bytes). */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024
/** Stored attachments older than this are removed at startup. */
export const ATTACHMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Host of the `nuxy-ext://attachments/<sha1>.<ext>` route that serves stored attachments. */
export const ATTACHMENT_PROTOCOL_HOST = 'attachments'

/** Stored file names: `<sha1>.<ext>`. */
const STORED_NAME = /^[0-9a-f]{40}\.[a-z0-9]{2,5}$/

/** `~/.cache/nuxy/attachments` (honours `XDG_CACHE_HOME`). */
export function attachmentsDir(): string {
  const cacheHome = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), '.cache')
  return path.join(cacheHome, 'nuxy', 'attachments')
}

export interface SaveAttachmentInput {
  /** `data:image/...;base64,...` */
  dataUrl?: string
  /** Absolute path, `~/...` or a `file://` URI. */
  path?: string
  /** Read the image currently on the system clipboard. */
  clipboard?: boolean
}

interface StoreOptions {
  dir?: string
}

type Fail = { success: false; error: string; code: string }

const fail = (code: string, error: string): Fail => ({ success: false, error, code })

function decodeDataUrl(dataUrl: string): Buffer | Fail {
  const match = /^data:image\/[a-z0-9.+-]+;base64,/i.exec(dataUrl)
  if (!match) return fail('INVALID_ARGS', 'dataUrl must be a base64 image data URL')
  const b64 = dataUrl.slice(match[0].length)
  // Reject before decoding: base64 is 4 chars per 3 bytes.
  if (Math.floor((b64.length * 3) / 4) > ATTACHMENT_MAX_BYTES + 2) {
    return fail('TOO_LARGE', 'Image is larger than 20 MB')
  }
  return Buffer.from(b64, 'base64')
}

function resolveInputPath(raw: string): string | null {
  let p = raw.trim()
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p)
    } catch {
      return null
    }
  } else if (p === '~' || p.startsWith('~/')) {
    p = path.join(os.homedir(), p.slice(1))
  }
  return path.isAbsolute(p) ? path.normalize(p) : null
}

async function readFromPath(raw: string): Promise<Buffer | Fail> {
  const p = resolveInputPath(raw)
  if (!p) return fail('INVALID_ARGS', 'path must be absolute')
  let stat: fs.Stats
  try {
    stat = await fs.promises.stat(p)
  } catch {
    return fail('NOT_FOUND', `File not found: ${p}`)
  }
  if (!stat.isFile()) return fail('NOT_FOUND', `Not a file: ${p}`)
  if (stat.size > ATTACHMENT_MAX_BYTES) return fail('TOO_LARGE', 'Image is larger than 20 MB')
  return fs.promises.readFile(p)
}

function readFromClipboard(): Buffer | Fail {
  const image = clipboard.readImage()
  if (image.isEmpty()) return fail('NO_IMAGE', 'Clipboard holds no image')
  return image.toPNG()
}

function dimensions(buf: Buffer, fallback: { width: number; height: number }) {
  try {
    const img = nativeImage.createFromBuffer(buf)
    if (!img.isEmpty()) {
      const { width, height } = img.getSize()
      if (width > 0 && height > 0) return { width, height }
    }
  } catch {
    /* fall back to header parsing */
  }
  return fallback
}

/**
 * Stores an image attachment under `<dir>/<sha1>.<ext>` and describes it.
 * Content is identified by its magic bytes; SVG and non-images are rejected.
 */
export async function saveAttachment(
  input: unknown,
  options: StoreOptions = {}
): Promise<IpcResult> {
  const args = (input ?? {}) as SaveAttachmentInput
  let buf: Buffer | Fail
  if (typeof args.dataUrl === 'string') buf = decodeDataUrl(args.dataUrl)
  else if (typeof args.path === 'string') buf = await readFromPath(args.path)
  else if (args.clipboard === true) buf = readFromClipboard()
  else return fail('INVALID_ARGS', 'Expected dataUrl, path or clipboard')
  if (!Buffer.isBuffer(buf)) return buf

  if (buf.length === 0) return fail('UNSUPPORTED_IMAGE', 'Empty image')
  if (buf.length > ATTACHMENT_MAX_BYTES) return fail('TOO_LARGE', 'Image is larger than 20 MB')

  const info = sniffImage(buf)
  const ext = info ? extForMime(info.mime) : null
  if (!info || !ext) return fail('UNSUPPORTED_IMAGE', 'Unsupported image format')
  const { width, height } = dimensions(buf, info)
  if (width <= 0 || height <= 0) return fail('UNSUPPORTED_IMAGE', 'Could not read image size')

  const sha1 = crypto.createHash('sha1').update(buf).digest('hex')
  const dir = options.dir ?? attachmentsDir()
  const dest = path.join(dir, `${sha1}.${ext}`)
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
    if (fs.existsSync(dest)) {
      const now = new Date()
      await fs.promises.utimes(dest, now, now)
    } else {
      await fs.promises.writeFile(dest, buf, { mode: 0o600 })
    }
  } catch (err) {
    log.error('Failed to store attachment', err)
    return fail('WRITE_FAILED', 'Could not store the image')
  }

  const attachment: QueryAttachment = {
    kind: 'image',
    path: dest,
    mime: info.mime,
    width,
    height,
    size: buf.length,
    sha1,
  }
  return { success: true, data: attachment }
}

/** Removes stored attachments older than `maxAgeMs`. Returns the number of files removed. */
export function cleanupAttachments(
  options: { dir?: string; now?: number; maxAgeMs?: number } = {}
): number {
  const dir = options.dir ?? attachmentsDir()
  const now = options.now ?? Date.now()
  const maxAge = options.maxAgeMs ?? ATTACHMENT_MAX_AGE_MS
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    const file = path.join(dir, name)
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile() || now - stat.mtimeMs <= maxAge) continue
      fs.unlinkSync(file)
      removed++
    } catch (err) {
      log.warn(`Failed to clean up attachment ${name}`, err)
    }
  }
  if (removed > 0) log.info(`Removed ${removed} expired attachment(s)`)
  return removed
}

/**
 * Absolute path of a stored attachment for the `nuxy-ext://attachments/<name>` route,
 * or null when the name is not a stored attachment.
 */
export function resolveAttachmentFile(name: string, dir = attachmentsDir()): string | null {
  if (!STORED_NAME.test(name)) return null
  const file = path.join(dir, name)
  return fs.existsSync(file) ? file : null
}
