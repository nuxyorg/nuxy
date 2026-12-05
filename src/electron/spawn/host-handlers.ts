import fs from 'fs'
import fsPromises from 'fs/promises'
import { createHash } from 'node:crypto'
import { clipboard, nativeImage, BrowserWindow } from 'electron'
import { HostChannel, MEDIA_COMMANDS, kernelLogger } from '@nuxyorg/core'
import type { ThemeDefinition, IconPackDefinition, MediaCommand } from '@nuxyorg/core'
import { assertHostPermission } from '../config/permissions.js'
import { resolveStoragePath } from '../config/storage-path.js'
import { writeFileAtomic } from '../config/atomic-write.js'
import { getExtensionById, loadedExtensions } from '../extensions/registry.js'
import { invokeExtension } from '../ipc/broker.js'
import { controlMedia, getArtwork, getNowPlaying, listPlayers } from '../media/index.js'
import { isMediaSource } from '../media/parse-mpris.js'
import { extensionDataDir } from './migrate-data.js'
import { extensionCacheDir } from '../protocol/extension-cache.js'

import { registerExtensionTheme } from '../themes/extension-themes.js'
import { registerIconPack } from '../icons/registry.js'
import {
  showNotification,
  closeNotification,
  validateNotificationOptions,
} from '../notifications/notifier.js'
import { showIsland, dismissIsland, setIslandStatus, setIslandLive } from '../island/service.js'
import {
  validateIslandOptions,
  validateIslandStatus,
  validateIslandLive,
} from '../island/validate.js'
import { getElevationService } from '../elevate/service.js'

const log = kernelLogger.child('HostHandlers')

/** `core.storage` directories and files are readable by their owner only. */
const STORAGE_DIR_MODE = 0o700
const STORAGE_FILE_MODE = 0o600

interface BrokerInvokePayload {
  targetId: string
  channel: string
  payload?: unknown
}

export interface HostCallReply {
  result?: unknown
  error?: string
}

/**
 * Parse file-manager clipboard payloads (`text/uri-list`, nautilus / GNOME formats)
 * into absolute paths. Exported for unit tests.
 */
export function parseClipboardFilePaths(raw: string): string[] {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return []

  let body = text
  const lower = text.toLowerCase()
  if (lower.startsWith('copy\n') || lower.startsWith('cut\n')) {
    const nl = text.indexOf('\n')
    body = text.slice(nl + 1)
  }

  const paths: string[] = []
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (!trimmed.startsWith('file:')) continue
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== 'file:') continue
      // file://nas/share/… names another machine — not a path this host can open.
      if (parsed.hostname && parsed.hostname !== 'localhost') continue
      let pathname = decodeURIComponent(parsed.pathname)
      // Windows file URLs look like /C:/Users/...
      if (/^\/[A-Za-z]:\//.test(pathname)) {
        pathname = pathname.slice(1)
      }
      if (pathname) paths.push(pathname)
    } catch {
      // skip malformed URIs
    }
  }
  return paths
}

/**
 * Files copied in a file manager. Linux reads the full list (nautilus / GNOME /
 * `text/uri-list`). macOS (`public.file-url`) and Windows (`FileNameW`) expose
 * only the first file through Electron's clipboard API.
 */
function clipboardReadFiles(): string[] {
  if (process.platform === 'darwin') {
    const paths = parseClipboardFilePaths(clipboard.read('public.file-url') ?? '')
    if (paths.length > 0) return paths
  }
  if (process.platform === 'win32') {
    const buf = clipboard.readBuffer('FileNameW')
    const path = buf && buf.length > 0 ? buf.toString('utf16le').replace(/\0+$/, '').trim() : ''
    if (path) return [path]
  }

  const formats =
    process.platform === 'linux'
      ? ['x-special/nautilus-clipboard', 'x-special/gnome-copied-files', 'text/uri-list']
      : ['text/uri-list']

  for (const format of formats) {
    const buf = clipboard.readBuffer(format)
    if (!buf || buf.length === 0) continue
    const paths = parseClipboardFilePaths(buf.toString('utf8'))
    if (paths.length > 0) return paths
  }
  return []
}

/**
 * Whether a password manager marked the clipboard content secret. KeePassXC, KDE
 * and others offer `x-kde-passwordManagerHint` with the value `secret`; macOS
 * password managers offer `org.nspasteboard.ConcealedType`.
 */
function isClipboardConcealed(): boolean {
  if (clipboard.has('org.nspasteboard.ConcealedType')) return true
  if (!clipboard.has('x-kde-passwordManagerHint')) return false
  const hint = clipboard
    .readBuffer('x-kde-passwordManagerHint')
    .toString('utf8')
    .replace(/\0+$/, '')
    .trim()
  return hint === 'secret'
}

/**
 * Identity of the clipboard image without encoding it. Extensions poll this every
 * second; `readImage` (PNG encode + base64 data URL of a possibly 4K image) on every
 * tick stalled the main process and churned native image memory.
 */
function clipboardImageSignature(): string | null {
  const format = clipboard.availableFormats().find((f) => f.startsWith('image/'))
  if (!format) return null
  const raw = clipboard.readBuffer(format)
  if (raw.length > 0) {
    return `${format}:${createHash('sha1').update(raw).digest('hex')}`
  }
  // The source offers no raw bytes for that format: a 64 px thumbnail still tells
  // images apart, at a fraction of the cost of encoding the full one.
  const image = clipboard.readImage()
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const thumb = image.resize({ width: 64 }).toBitmap()
  return `${width}x${height}:${createHash('sha1').update(thumb).digest('hex')}`
}

export async function handleHostCall(
  extId: string,
  channel: string,
  payload: unknown
): Promise<HostCallReply> {
  const ext = getExtensionById(extId)
  if (!ext) {
    return { error: `Extension not found: ${extId}` }
  }

  if (channel === HostChannel.BROKER_INVOKE) {
    if (
      typeof payload !== 'object' ||
      payload === null ||
      typeof (payload as BrokerInvokePayload).targetId !== 'string' ||
      typeof (payload as BrokerInvokePayload).channel !== 'string'
    ) {
      return { error: 'Invalid broker invoke payload: missing targetId or channel' }
    }
    const { targetId, channel: targetChannel, payload: pl } = payload as BrokerInvokePayload
    const result = await invokeExtension(extId, targetId, targetChannel, pl)
    if (!result.success) {
      return { error: result.error ?? 'Broker invoke failed' }
    }
    return { result: result.data }
  }

  const denied = assertHostPermission(ext.manifest, channel)
  if (denied) {
    return { error: denied.error ?? 'PERMISSION_DENIED' }
  }

  try {
    switch (channel) {
      case HostChannel.CLIPBOARD_READ:
        return { result: clipboard.readText() }

      case HostChannel.CLIPBOARD_READ_TEXT_INFO:
        // Checked and read in one synchronous step, so the content cannot change
        // in between; a secret's text never reaches the extension worker.
        if (isClipboardConcealed()) return { result: { text: '', concealed: true } }
        return { result: { text: clipboard.readText(), concealed: false } }

      case HostChannel.CLIPBOARD_WRITE:
        if (typeof payload !== 'string') {
          return { error: 'CLIPBOARD_WRITE: payload must be a string' }
        }
        clipboard.writeText(payload)
        return { result: true }

      case HostChannel.CLIPBOARD_READ_IMAGE: {
        const image = clipboard.readImage()
        if (!image.isEmpty()) {
          return { result: image.toDataURL() }
        }
        return { result: null }
      }

      case HostChannel.CLIPBOARD_IMAGE_SIGNATURE:
        return { result: clipboardImageSignature() }

      case HostChannel.CLIPBOARD_WRITE_IMAGE: {
        if (typeof payload !== 'string') {
          return { error: 'CLIPBOARD_WRITE_IMAGE: payload must be a dataURL string' }
        }
        const img = nativeImage.createFromDataURL(payload)
        clipboard.writeImage(img)
        return { result: true }
      }

      case HostChannel.CLIPBOARD_WRITE_FILES: {
        if (!Array.isArray(payload) || !payload.every((p) => typeof p === 'string')) {
          return { error: 'CLIPBOARD_WRITE_FILES: payload must be string[]' }
        }
        const paths = payload as string[]
        const uriList = paths.map((p) => `file://${p}`).join('\n') + '\n'
        if (process.platform === 'linux') {
          clipboard.writeBuffer(
            'x-special/nautilus-clipboard',
            Buffer.from(`copy\n${uriList}`, 'utf8')
          )
        } else {
          clipboard.writeBuffer('text/uri-list', Buffer.from(uriList, 'utf8'))
        }
        return { result: true }
      }

      case HostChannel.CLIPBOARD_READ_FILES:
        return { result: clipboardReadFiles() }

      case HostChannel.FS_FILE_EXISTS: {
        if (typeof payload !== 'string') {
          return { error: 'FS_FILE_EXISTS: payload must be a path string' }
        }
        return { result: fs.existsSync(payload) }
      }

      case HostChannel.FS_CACHE_DIR: {
        const dir = extensionCacheDir(extId)
        await fsPromises.mkdir(dir, { recursive: true, mode: STORAGE_DIR_MODE })
        return { result: dir }
      }

      case HostChannel.STORAGE_READ: {
        if (typeof payload !== 'string') {
          return { error: 'STORAGE_READ: payload must be a file path string' }
        }
        const dataDir = extensionDataDir(extId)
        const filePath = resolveStoragePath(dataDir, payload)
        try {
          const fileContent = await fsPromises.readFile(filePath, 'utf8')
          return { result: JSON.parse(fileContent) }
        } catch {
          return { result: null }
        }
      }

      case HostChannel.STORAGE_WRITE: {
        if (
          typeof payload !== 'object' ||
          payload === null ||
          typeof (payload as Record<string, unknown>).file !== 'string'
        ) {
          return { error: 'STORAGE_WRITE: payload must be { file: string, data: unknown }' }
        }
        const { file, data } = payload as { file: string; data: unknown }
        const dataDir = extensionDataDir(extId)
        // Extension data may hold secrets (e.g. a pairing key): owner-only.
        // `mode` only applies on creation, so tighten existing entries too.
        await fsPromises.mkdir(dataDir, { recursive: true, mode: STORAGE_DIR_MODE })
        await fsPromises.chmod(dataDir, STORAGE_DIR_MODE).catch(() => {})
        const filePath = resolveStoragePath(dataDir, file)
        // Atomic: a crash or power loss mid-write never leaves a truncated file.
        await writeFileAtomic(filePath, JSON.stringify(data, null, 2), STORAGE_FILE_MODE)
        await fsPromises.chmod(filePath, STORAGE_FILE_MODE).catch(() => {})
        return { result: true }
      }

      case HostChannel.MEDIA_GET_NOW_PLAYING:
        return { result: await getNowPlaying() }

      case HostChannel.MEDIA_LIST_PLAYERS:
        return { result: await listPlayers() }

      case HostChannel.MEDIA_GET_ARTWORK: {
        const source = (payload as { source?: unknown } | null | undefined)?.source
        if (source !== undefined && !isMediaSource(source)) {
          return { error: 'MEDIA_GET_ARTWORK: source must be a NowPlaying.source string' }
        }
        return { result: await getArtwork(source !== undefined ? { source } : {}) }
      }

      case HostChannel.MEDIA_CONTROL: {
        const p = payload as { command?: unknown; source?: unknown } | null
        if (!p || !MEDIA_COMMANDS.includes(p.command as MediaCommand)) {
          return { error: `MEDIA_CONTROL: command must be one of ${MEDIA_COMMANDS.join(' | ')}` }
        }
        if (p.source !== undefined && !isMediaSource(p.source)) {
          return { error: 'MEDIA_CONTROL: source must be a NowPlaying.source string' }
        }
        const options = p.source !== undefined ? { source: p.source as string } : {}
        return { result: await controlMedia(p.command as MediaCommand, options) }
      }

      case HostChannel.THEME_REGISTER: {
        if (ext.manifest.type !== 'theme') {
          return { error: 'PERMISSION_DENIED: Only theme extensions can register themes' }
        }
        const def = payload as ThemeDefinition
        if (!def?.name || typeof def.name !== 'string' || !def.colors) {
          return { error: 'Invalid ThemeDefinition: missing name or colors' }
        }
        registerExtensionTheme(def)
        log.info(`Extension "${extId}" registered theme: ${def.name}`)
        return { result: true }
      }

      case HostChannel.ICONPACK_REGISTER: {
        if (ext.manifest.type !== 'iconpack') {
          return { error: 'PERMISSION_DENIED: Only iconpack extensions can register icon packs' }
        }
        const def = payload as IconPackDefinition
        if (!def?.name || typeof def.name !== 'string' || !def.icons) {
          return { error: 'Invalid IconPackDefinition: missing name or icons' }
        }
        registerIconPack(def)
        log.info(`Extension "${extId}" registered icon pack: ${def.name}`)
        return { result: true }
      }

      case HostChannel.IPC_BROADCAST: {
        const p = payload as { channel?: string; data?: unknown } | null
        if (!p || typeof p.channel !== 'string') {
          return { error: 'IPC_BROADCAST: payload must be { channel: string, data: unknown }' }
        }
        // Sender id comes from the worker, never from the payload (spoof-proof).
        BrowserWindow.getAllWindows().forEach((win) => {
          if (!win.isDestroyed()) win.webContents.send('ext:broadcast', extId, p.channel, p.data)
        })
        return { result: true }
      }

      case HostChannel.REGISTRY_GET_CALLABLE_TOOLS: {
        const tools = loadedExtensions
          .filter((ext) => !ext.disabled && ext.manifest.type === 'tool')
          .map((ext) => ({
            id: ext.id,
            manifest: { name: ext.manifest.name },
          }))
        return { result: tools }
      }

      case HostChannel.NOTIFICATION_SHOW: {
        const opts = validateNotificationOptions(payload)
        if (typeof opts === 'string') return { error: opts }
        return { result: showNotification(extId, opts) }
      }

      case HostChannel.NOTIFICATION_CLOSE: {
        const id = (payload as { id?: unknown } | null)?.id
        if (typeof id !== 'string') {
          return { error: 'NOTIFICATION_CLOSE: payload must be { id: string }' }
        }
        closeNotification(extId, id)
        return { result: true }
      }

      case HostChannel.ISLAND_SHOW: {
        const opts = validateIslandOptions(payload)
        if (typeof opts === 'string') return { error: opts }
        return { result: showIsland(extId, opts) }
      }

      case HostChannel.ISLAND_DISMISS: {
        const id = (payload as { id?: unknown } | null)?.id
        if (typeof id !== 'string') {
          return { error: 'ISLAND_DISMISS: payload must be { id: string }' }
        }
        dismissIsland(extId, id)
        return { result: true }
      }

      case HostChannel.ISLAND_SET_LIVE: {
        const live = validateIslandLive(payload)
        if (typeof live === 'string') return { error: live }
        return { result: setIslandLive(extId, live) }
      }

      case HostChannel.ISLAND_SET_STATUS: {
        const status = validateIslandStatus(payload)
        if (typeof status === 'string') return { error: status }
        setIslandStatus(extId, status)
        return { result: true }
      }

      case HostChannel.ELEVATE_RUN: {
        if (typeof payload !== 'object' || payload === null) {
          return { error: 'ELEVATE_RUN: payload must be { cmd, args, timeoutSecs? }' }
        }
        const req = payload as { cmd: string; args: string[]; timeoutSecs?: number }
        log.info(`elevate:run from "${extId}"`, { cmd: req.cmd, args: req.args })
        return { result: await getElevationService().run(req) }
      }

      case HostChannel.ELEVATE_STATUS:
        return { result: getElevationService().status() }

      case HostChannel.ELEVATE_START: {
        const minutes = (payload as { minutes?: unknown } | null)?.minutes
        if (typeof minutes !== 'number') {
          return { error: 'ELEVATE_START: payload must be { minutes: number }' }
        }
        log.info(`elevate:start from "${extId}"`, { minutes })
        return { result: await getElevationService().start(minutes) }
      }

      case HostChannel.ELEVATE_STOP:
        log.info(`elevate:stop from "${extId}"`)
        return { result: getElevationService().stop() }

      default:
        return { error: `Unknown host channel: ${channel}` }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    log.error(`Host call error on channel "${channel}" in "${extId}"`, {
      error: message,
    })
    return { error: message }
  }
}
