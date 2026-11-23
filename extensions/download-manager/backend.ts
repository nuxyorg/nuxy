import type { CoreContext, IpcInvokeContext } from '@nuxyorg/extension-sdk'
import type { SpawnHandle } from '@nuxyorg/core'
import type {
  AddDownloadPayload,
  AddChoices,
  DownloadIdPayload,
  DownloadItem,
  DownloadStatus,
  RegisterExternalPayload,
  RemoveExternalPayload,
  UpdateExternalPayload,
} from './types.ts'
import { candidateFileName } from './utils/unique-name.ts'
import { parseConfirmMode, type ConfirmMode } from './utils/confirm.ts'
import { createClipService } from './utils/clip-service.ts'
import { createLinkService, type MediaPreview } from './utils/link-service.ts'
import type { LinkInfo } from './utils/link-probe.ts'
import { isExecutablePath } from './utils/executable.ts'
import { aria2Args, clampConnections, createAria2OutputParser } from './utils/aria2.ts'
import type { AddDefaults, Engine } from './utils/add-form.ts'

const QUEUE_FILE = 'queue.json'
const CHOICES_FILE = 'add-choices.json'
/** Folders the new-download form offers when they exist. */
const STANDARD_DIRS = [
  '~/Downloads',
  '~/Desktop',
  '~/Videos',
  '~/Music',
  '~/Pictures',
  '~/Documents',
]
const MAX_RECENT_DIRS = 5
const LIVE = new Set<DownloadStatus>(['queued', 'downloading', 'paused'])

/** External jobs are changed only by their owner (or by this extension itself). */
function assertOwner(extensionId: string, context?: IpcInvokeContext): void {
  const caller = context?.callerExtId
  if (caller === undefined || caller === 'com.nuxy.download-manager') return
  if (caller !== extensionId) throw new Error('Not authorized to change this download')
}
const POLL_INTERVAL_MS = 1000
/** Longest a progress update waits before it is saved. */
const PERSIST_THROTTLE_MS = 1000

interface ActiveDownload {
  handle: SpawnHandle
  /** Null for aria2c, whose progress comes from its output. */
  pollTimer: ReturnType<typeof setInterval> | null
  lastBytes: number
  lastSampleAt: number
}

function resolveDownloadDir(core: CoreContext, configured: string): string {
  const trimmed = configured.trim() || '~/Downloads'
  if (trimmed.startsWith('~/')) {
    return `${core.fs.homedir()}/${trimmed.slice(2)}`
  }
  return trimmed
}

/** A folder from the form: `~/…` or absolute, never relative to the app's working directory. */
function resolveChosenDir(core: CoreContext, dir: string): string {
  const trimmed = dir.trim().replace(/\/+$/, '')
  if (trimmed === '~') return core.fs.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('/')) return resolveDownloadDir(core, trimmed)
  throw new Error('Folder must be an absolute path or start with ~/')
}

function fileNameFromUrl(url: URL): string {
  const segments = url.pathname.split('/').filter(Boolean)
  const last = segments.pop()
  return last && last.trim() ? last : 'download'
}

function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? 'download'
  const cleaned = base.replace(/[^\w.\-() ]+/g, '_').trim()
  // "." and ".." would point at the download folder or its parent.
  if (!cleaned || /^\.+$/.test(cleaned)) return 'download'
  return cleaned
}

/** "name (999).ext" is the last name tried before an add fails. */
const MAX_NAME_ATTEMPTS = 999

/** Statuses whose file curl may still create or write. */
const LIVE_STATUSES = new Set<DownloadStatus>(['queued', 'downloading', 'paused'])

function dirname(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return idx > 0 ? filePath.slice(0, idx) : filePath
}

function isHttpUrl(text: string): boolean {
  try {
    const parsed = new URL(text)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'download-manager' })
  core.registry.registerProvider({ name: 'download-manager' })

  const items = new Map<string, DownloadItem>()
  const clips = createClipService(core, 'com.nuxy.download-manager')
  const links = createLinkService(core, 'com.nuxy.download-manager')
  const active = new Map<string, ActiveDownload>()

  function touch(id: string, patch: Partial<DownloadItem>): void {
    const current = items.get(id)
    if (!current) return
    items.set(id, { ...current, ...patch, updatedAt: new Date().toISOString() })
  }

  let persistTimer: ReturnType<typeof setTimeout> | null = null

  function persist(): void {
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    void core.storage.write(QUEUE_FILE, Array.from(items.values()))
  }

  /**
   * Saves within `PERSIST_THROTTLE_MS`, batching what comes before. For progress
   * updates, which arrive many times a second (HLS fragments); `list` reads memory.
   */
  function persistSoon(): void {
    persistTimer ??= setTimeout(persist, PERSIST_THROTTLE_MS)
  }

  function groupItems(groupId: string, extensionId?: string): DownloadItem[] {
    return [...items.values()].filter(
      (i) => i.group?.id === groupId && (!extensionId || i.source?.extensionId === extensionId)
    )
  }

  /** Controls of a part act on its group's output job (the owner knows only that one). */
  function controlTarget(item: DownloadItem | undefined): DownloadItem | undefined {
    if (!item?.group || item.group.role !== 'part') return item
    return (
      groupItems(item.group.id, item.source?.extensionId).find((i) => i.group?.role === 'output') ??
      item
    )
  }

  function findBySource(extensionId: string, jobId: string): DownloadItem | undefined {
    return Array.from(items.values()).find(
      (item) => item.source?.extensionId === extensionId && item.source?.jobId === jobId
    )
  }

  function stopPolling(id: string): void {
    const a = active.get(id)
    if (!a) return
    if (a.pollTimer !== null) clearInterval(a.pollTimer)
    active.delete(id)
  }

  function startPolling(id: string, filePath: string, handle: SpawnHandle): void {
    const a: ActiveDownload = {
      handle,
      pollTimer: setInterval(() => {
        void core.fs
          .stat(filePath)
          .then((stat) => {
            const now = Date.now()
            const prev = active.get(id)
            if (!prev) return
            const elapsedSec = (now - prev.lastSampleAt) / 1000
            const deltaBytes = stat.size - prev.lastBytes
            const speedBps = elapsedSec > 0 ? Math.max(0, deltaBytes / elapsedSec) : 0
            prev.lastBytes = stat.size
            prev.lastSampleAt = now
            touch(id, { bytesDownloaded: stat.size, speedBps })
            persist()
          })
          .catch((err) => core.logger.warn('Failed to sample download progress', err))
      }, POLL_INTERVAL_MS),
      lastBytes: 0,
      lastSampleAt: Date.now(),
    }
    active.set(id, a)
    handle.onClose((code) => onProcessClose(id, code, null))
  }

  function onProcessClose(id: string, code: number | null, reason: string | null): void {
    stopPolling(id)
    const current = items.get(id)
    // A pause kills the process too; do not overwrite the 'paused' status
    // a close that races in after pause() already set it.
    if (!current || current.status !== 'downloading') return
    if (code === 0) {
      touch(id, {
        status: 'completed',
        speedBps: 0,
        ...(current.totalBytes !== null ? { bytesDownloaded: current.totalBytes } : {}),
      })
    } else {
      touch(id, {
        status: 'failed',
        speedBps: 0,
        error: reason ?? `Download process exited with code ${code}`,
      })
    }
    persist()
  }

  function spawnCurl(item: DownloadItem, resume: boolean): SpawnHandle {
    // -sS: no progress meter on stderr, which nothing reads (a full pipe stalls curl).
    const args = resume
      ? ['-fL', '-sS', '-C', '-', '-o', item.filePath, item.url]
      : ['-fL', '-sS', '-o', item.filePath, item.url]
    return core.shell.spawn('curl', args)
  }

  function spawnAria2(item: DownloadItem, resume: boolean): void {
    const handle = core.shell.spawn(
      'aria2c',
      aria2Args({
        url: item.url,
        dir: dirname(item.filePath),
        fileName: item.fileName,
        connections: clampConnections(item.connections),
        resume,
      })
    )
    const parser = createAria2OutputParser()
    active.set(item.id, { handle, pollTimer: null, lastBytes: 0, lastSampleAt: Date.now() })
    handle.onData((chunk) => {
      const readouts = parser.push(chunk)
      const last = readouts.at(-1)
      if (!last || !active.has(item.id)) return
      touch(item.id, {
        bytesDownloaded: last.bytesDownloaded,
        speedBps: last.speedBps,
        ...(last.totalBytes !== null ? { totalBytes: last.totalBytes } : {}),
      })
      persistSoon()
    })
    handle.onClose((code) => onProcessClose(item.id, code, parser.lastError()))
  }

  async function startDownload(item: DownloadItem, resume: boolean): Promise<void> {
    if (item.engine === 'aria2') {
      spawnAria2(item, resume)
    } else {
      const handle = spawnCurl(item, resume)
      startPolling(item.id, item.filePath, handle)
    }
    touch(item.id, { status: 'downloading', error: null })
    persist()
  }

  /** Whether aria2c can be run; a found one is remembered, a missing one checked again. */
  let aria2Found = false
  async function hasAria2(): Promise<boolean> {
    if (aria2Found) return true
    try {
      aria2Found = (await core.shell.exec('aria2c', ['--version'])).code === 0
    } catch {
      aria2Found = false
    }
    return aria2Found
  }

  let choices: AddChoices | null = null
  const choicesLoaded = core.storage
    .read<AddChoices>(CHOICES_FILE)
    .then((saved) => {
      choices ??= saved
    })
    .catch(() => undefined)

  function rememberChoice(engine: Engine, connections: number, dir: string | undefined): void {
    const recentDirs = choices?.recentDirs ?? []
    const trimmed = dir?.trim()
    choices = {
      engine,
      connections,
      recentDirs: trimmed
        ? [trimmed, ...recentDirs.filter((d) => d !== trimmed)].slice(0, MAX_RECENT_DIRS)
        : recentDirs,
    }
    void core.storage.write(CHOICES_FILE, choices)
  }

  core.ipc.handle('addDefaults', async (): Promise<AddDefaults> => {
    await choicesLoaded
    const aria2 = await hasAria2()
    const dir = ((await core.settings.read<string>('downloadDir')) ?? '').trim() || '~/Downloads'
    const folders: string[] = []
    const seen = new Set<string>()
    const offer = (folder: string): void => {
      const key = resolveDownloadDir(core, folder)
      if (seen.has(key)) return
      seen.add(key)
      folders.push(folder)
    }
    offer(dir)
    for (const recent of choices?.recentDirs ?? []) offer(recent)
    for (const standard of STANDARD_DIRS) {
      const stat = await core.fs.stat(resolveDownloadDir(core, standard)).catch(() => null)
      if (stat?.isDir) offer(standard)
    }
    const engine: Engine = aria2 && (choices?.engine ?? 'aria2') === 'aria2' ? 'aria2' : 'curl'
    return {
      engine,
      connections: clampConnections(choices?.connections ?? 8),
      dir,
      aria2,
      folders,
    }
  })

  async function restoreQueue(): Promise<void> {
    const saved = await core.storage.read<DownloadItem[]>(QUEUE_FILE)
    if (!saved) return
    for (const saved_item of saved) {
      // Any item that was mid-flight when the app last shut down had its
      // underlying curl process killed along with it — it cannot silently
      // resume, so surface it as failed rather than implying it's still moving.
      const restored: DownloadItem =
        saved_item.status === 'downloading'
          ? {
              ...saved_item,
              status: 'failed',
              error: 'Download interrupted by app restart',
              speedBps: 0,
            }
          : saved_item
      items.set(restored.id, restored)
    }
    persist()
  }

  void restoreQueue()

  core.ipc.handle('list', async (): Promise<DownloadItem[]> => {
    return Array.from(items.values())
  })

  /** Paths picked by an add that has not created its item yet. */
  const claimedPaths = new Set<string>()

  function isPathInUse(filePath: string): boolean {
    if (claimedPaths.has(filePath)) return true
    for (const item of items.values()) {
      if (item.filePath === filePath && LIVE_STATUSES.has(item.status)) return true
    }
    return false
  }

  /**
   * First free name among "name.ext", "name (2).ext", … — never an existing
   * file, nor one another live download will write. The pick is claimed
   * synchronously after the last await, so concurrent adds cannot share it;
   * the caller releases the claim once its item is in `items`.
   */
  async function claimFileName(dir: string, name: string): Promise<string> {
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt++) {
      const candidate = candidateFileName(name, attempt)
      const filePath = `${dir}/${candidate}`
      if (isPathInUse(filePath)) continue
      if (await core.fs.fileExists(filePath)) continue
      if (isPathInUse(filePath)) continue
      claimedPaths.add(filePath)
      return candidate
    }
    throw new Error(`No free file name for "${name}" in ${dir}`)
  }

  async function queueDownload(payload: unknown): Promise<DownloadItem> {
    const {
      url: rawUrl,
      fileName,
      dir,
      engine,
      connections,
      totalBytes,
    } = payload as AddDownloadPayload

    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      throw new Error('Invalid URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Invalid URL: only http/https are supported')
    }

    const useAria2 = engine === 'aria2'
    if (useAria2 && !(await hasAria2())) {
      throw new Error('Multipart downloads need aria2c; install the aria2 package')
    }
    const parts = clampConnections(connections)

    const downloadDir = dir?.trim()
      ? resolveChosenDir(core, dir)
      : resolveDownloadDir(core, (await core.settings.read<string>('downloadDir')) ?? '~/Downloads')
    await core.fs.mkdir(downloadDir, { recursive: true })

    const safeName = await claimFileName(
      downloadDir,
      sanitizeFileName(fileName?.trim() || fileNameFromUrl(parsed))
    )
    const filePath = `${downloadDir}/${safeName}`
    const now = new Date().toISOString()

    const item: DownloadItem = {
      id: crypto.randomUUID(),
      url: rawUrl,
      fileName: safeName,
      filePath,
      status: 'queued',
      bytesDownloaded: 0,
      totalBytes:
        typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0
          ? totalBytes
          : null,
      speedBps: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
      thumbnail: null,
      ...(useAria2 ? { engine: 'aria2' as const, connections: parts } : {}),
    }
    items.set(item.id, item)
    claimedPaths.delete(filePath)
    persist()
    if (engine) {
      await choicesLoaded
      rememberChoice(
        useAria2 ? 'aria2' : 'curl',
        useAria2 ? parts : (choices?.connections ?? 8),
        dir
      )
    }

    await startDownload(item, false)
    core.logger.info(`Queued download: ${item.url} -> ${item.filePath}`)
    return items.get(item.id) as DownloadItem
  }

  // Public: the shell calls it for the omnibar's Tool actions group.
  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: unknown[] }> => {
      const text = (payload as { text?: string } | null | undefined)?.text ?? ''
      const trimmed = text.trim()
      if (!isHttpUrl(trimmed)) return { items: [] }

      return {
        items: [
          {
            id: 'com.nuxy.download-manager',
            title: core.i18n.t('provider.download', { url: trimmed }),
            subtitle: core.i18n.t('provider.subtitle'),
            icon: 'download',
            // Opens the tool on the url: its New download form asks how and where first.
            isTool: true,
            initialQuery: trimmed,
          },
        ],
      }
    },
    { expose: 'public' }
  )

  // Private: the tool asks before starting a download opened by a deeplink (see utils/confirm.ts).
  core.ipc.handle('getConfirmMode', async (): Promise<ConfirmMode> => {
    return parseConfirmMode(await core.settings.read<string>('confirmDeeplinks'))
  })

  // Private: what the new-download form shows about a link before it is downloaded.
  core.ipc.handle('probeLink', async (payload: unknown): Promise<LinkInfo> => {
    return links.probe(String((payload as { url?: unknown } | null)?.url ?? ''))
  })

  core.ipc.handle('probeMedia', async (payload: unknown): Promise<MediaPreview> => {
    return links.media(String((payload as { url?: unknown } | null)?.url ?? ''))
  })

  core.ipc.handle('freeSpace', async (payload: unknown): Promise<number | null> => {
    const dir = String((payload as { dir?: unknown } | null)?.dir ?? '')
    try {
      return await links.freeSpace(resolveChosenDir(core, dir))
    } catch {
      return null
    }
  })

  core.ipc.handle('add', async (payload: unknown): Promise<DownloadItem> => {
    return queueDownload(payload)
  })

  core.ipc.handle('pause', async (payload: unknown): Promise<void> => {
    const item = controlTarget(items.get((payload as DownloadIdPayload).id))
    const id = item?.id ?? ''
    if (!item || item.status !== 'downloading') return
    if (item.source) {
      await core.extensions.invoke(item.source.extensionId, 'pause', { jobId: item.source.jobId })
      touch(id, { status: 'paused', speedBps: 0 })
      persist()
      return
    }
    const a = active.get(id)
    a?.handle.kill()
    stopPolling(id)
    touch(id, { status: 'paused', speedBps: 0 })
    persist()
  })

  core.ipc.handle('resume', async (payload: unknown): Promise<void> => {
    const item = controlTarget(items.get((payload as DownloadIdPayload).id))
    const id = item?.id ?? ''
    if (!item || (item.status !== 'paused' && item.status !== 'failed')) return
    if (item.source) {
      try {
        await core.extensions.invoke(item.source.extensionId, 'resume', {
          jobId: item.source.jobId,
        })
      } catch (err) {
        // Not left "downloading" at 0 B/s: say why it could not continue.
        touch(id, {
          status: 'failed',
          speedBps: 0,
          error: err instanceof Error ? err.message : String(err),
        })
        persist()
        return
      }
      touch(id, { status: 'downloading', error: null })
      persist()
      return
    }
    await startDownload(item, true)
  })

  core.ipc.handle('cancel', async (payload: unknown): Promise<void> => {
    const item = controlTarget(items.get((payload as DownloadIdPayload).id))
    const id = item?.id ?? ''
    if (!item) return
    if (item.source) {
      await core.extensions.invoke(item.source.extensionId, 'cancel', {
        jobId: item.source.jobId,
      })
      touch(id, { status: 'cancelled', speedBps: 0 })
      persist()
      return
    }
    const a = active.get(id)
    a?.handle.kill()
    stopPolling(id)
    const partials =
      item.engine === 'aria2' ? [item.filePath, `${item.filePath}.aria2`] : [item.filePath]
    for (const path of partials) {
      if (await core.fs.fileExists(path)) await core.fs.rm(path)
    }
    touch(id, { status: 'cancelled', speedBps: 0 })
    persist()
  })

  core.ipc.handle(
    'registerExternal',
    async (payload: unknown, context?: IpcInvokeContext): Promise<DownloadItem> => {
      const {
        extensionId,
        jobId,
        url,
        fileName,
        filePath,
        totalBytes,
        thumbnail,
        groupId,
        role,
        label,
      } = payload as RegisterExternalPayload
      assertOwner(extensionId, context)
      const now = new Date().toISOString()
      const item: DownloadItem = {
        id: crypto.randomUUID(),
        url,
        fileName: sanitizeFileName(fileName),
        filePath: filePath ?? '',
        status: 'downloading',
        bytesDownloaded: 0,
        totalBytes: totalBytes ?? null,
        speedBps: 0,
        error: null,
        createdAt: now,
        updatedAt: now,
        source: { extensionId, jobId },
        thumbnail: thumbnail ?? null,
        ...(typeof groupId === 'string' && groupId
          ? {
              group: {
                id: groupId,
                role: role === 'part' ? ('part' as const) : ('output' as const),
                ...(typeof label === 'string' && label ? { label } : {}),
              },
            }
          : {}),
      }
      items.set(item.id, item)
      persist()
      return item
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'updateExternal',
    async (payload: unknown, context?: IpcInvokeContext): Promise<void> => {
      const { extensionId, jobId, filePath, ...patch } = payload as UpdateExternalPayload
      assertOwner(extensionId, context)
      const item = findBySource(extensionId, jobId)
      if (!item) return
      // Progress alone is batched; a status change (done, failed, …) is saved at once.
      const progressOnly =
        (patch.status === undefined || patch.status === item.status) && patch.error === undefined
      touch(item.id, { ...patch, ...(filePath ? { filePath } : {}) })
      if (progressOnly) persistSoon()
      else persist()
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'removeExternal',
    async (payload: unknown, context?: IpcInvokeContext): Promise<void> => {
      const { extensionId, jobId } = payload as RemoveExternalPayload
      assertOwner(extensionId, context)
      const item = findBySource(extensionId, jobId)
      if (!item) return
      items.delete(item.id)
      void clips.remove(item.id)
      persist()
    },
    { expose: 'public' }
  )

  /** Removes a whole group (any of its items given); a running group is cancelled first. */
  core.ipc.handle('removeGroup', async (payload: unknown): Promise<void> => {
    const item = items.get((payload as DownloadIdPayload).id)
    if (!item) return
    if (!item.group) {
      items.delete(item.id)
      void clips.remove(item.id)
      persist()
      return
    }
    const members = groupItems(item.group.id, item.source?.extensionId)
    const output = controlTarget(item)
    if (output?.source && members.some((m) => LIVE.has(m.status))) {
      try {
        await core.extensions.invoke(output.source.extensionId, 'cancel', {
          jobId: output.source.jobId,
        })
      } catch (err) {
        // The items go anyway; the owner may already have finished or failed.
        core.logger.warn('Cancelling a linked download failed', String(err))
      }
    }
    for (const m of members) {
      items.delete(m.id)
      void clips.remove(m.id)
    }
    persist()
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<void> => {
    const { id } = payload as DownloadIdPayload
    stopPolling(id)
    items.delete(id)
    void clips.remove(id)
    persist()
  })

  /** Url of the silent preview clip of a finished video download, or null. */
  core.ipc.handle('previewClip', async (payload: unknown): Promise<string | null> => {
    const item = items.get((payload as DownloadIdPayload).id)
    return item ? clips.get(item) : null
  })

  core.ipc.handle('openFile', async (payload: unknown): Promise<void> => {
    const { id } = payload as DownloadIdPayload
    const item = items.get(id)
    if (!item) throw new Error('Download not found')
    if (await core.fs.fileExists(item.filePath)) {
      // A launcher, script or installer is shown, not run.
      if (isExecutablePath(item.filePath)) await openDir(dirname(item.filePath))
      else await core.shell.open(item.filePath)
      return
    }
    // The url comes from the queue file: only a web page goes to the system opener.
    if (!/^https?:\/\//i.test(item.url)) throw new Error('Not a web url')
    await core.shell.open(item.url)
  })

  /** Opens `dir` in the file manager, only if it is a directory (`x.desktop/..` is not). */
  async function openDir(dir: string): Promise<void> {
    const stat = await core.fs.stat(dir).catch(() => null)
    if (!stat?.isDir) throw new Error('Folder not found')
    await core.shell.open(dir)
  }

  core.ipc.handle('openFolder', async (payload: unknown): Promise<void> => {
    const { id } = payload as DownloadIdPayload
    const item = items.get(id)
    if (!item) throw new Error('Download not found')
    await openDir(dirname(item.filePath))
  })
}

// Re-exported only so DownloadStatus stays referenced for downstream typing.
export type { DownloadStatus }
