import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { type CoreContext, type IpcInvokeContext } from '@nuxyorg/extension-sdk'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import type { DownloadItem } from '../types.ts'

const VIDEO_DL_ID = 'com.nuxy.video-downloader'

interface FakeSpawnHandle {
  onData: (handler: (chunk: string) => void) => void
  onClose: (handler: (code: number | null) => void) => void
  kill: (signal?: string) => void
  emitClose: (code: number | null) => void
  emitData: (chunk: string) => void
}

function createFakeSpawnHandle(): FakeSpawnHandle {
  let closeHandler: ((code: number | null) => void) | null = null
  let dataHandler: ((chunk: string) => void) | null = null
  return {
    onData: (handler) => {
      dataHandler = handler
    },
    emitData(chunk) {
      dataHandler?.(chunk)
    },
    onClose: (handler) => {
      closeHandler = handler
    },
    kill: vi.fn(),
    emitClose(code) {
      closeHandler?.(code)
    },
  }
}

describe('download-manager backend', () => {
  let core: CoreContext
  let handlers: Record<string, (payload?: unknown, context?: IpcInvokeContext) => Promise<unknown>>
  let publicChannels: Set<string>
  let spawnHandle: FakeSpawnHandle

  beforeEach(() => {
    vi.useFakeTimers()
    spawnHandle = createFakeSpawnHandle()
    ;({ core, handlers, publicChannels } = createMockCore({
      fs: {
        homedir: vi.fn().mockReturnValue('/home/test'),
        mkdir: vi.fn().mockResolvedValue(undefined),
        stat: vi.fn().mockResolvedValue({ isDir: false, size: 0, mtimeMs: 0 }),
        rm: vi.fn().mockResolvedValue(undefined),
        fileExists: vi.fn().mockResolvedValue(false),
      },
      shell: {
        spawn: vi.fn().mockReturnValue(spawnHandle),
        exec: vi.fn().mockResolvedValue({ stdout: '', code: 0 }),
        open: vi.fn().mockResolvedValue(undefined),
      },
      settings: {
        read: vi.fn(async (key: string) => {
          if (key === 'downloadDir') return '~/Downloads'
          return null
        }),
        write: vi.fn().mockResolvedValue(undefined),
      },
      storage: {
        read: vi.fn().mockResolvedValue(null),
        write: vi.fn().mockResolvedValue(undefined),
      },
    }))
    register(core)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('registers as a tool', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'download-manager' })
  })

  it('registers as a provider', () => {
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'download-manager' })
  })

  it('exposes eval and the external-job channels publicly, matching manifest.ipc.public', () => {
    // eval must be public: the shell (another extension) calls it for the Tool actions group.
    expect(publicChannels).toEqual(
      new Set(['eval', 'registerExternal', 'updateExternal', 'removeExternal'])
    )
  })

  describe('eval handler', () => {
    it('offers a download action item when the query is an http(s) url', async () => {
      const res = (await handlers.eval({ text: 'https://example.com/file.iso' })) as {
        items: unknown[]
      }
      expect(res.items).toHaveLength(1)
      // Opens the tool with the url (its New download form); no channel call, so nothing
      // depends on the shell being allowed to call a private handler.
      expect(res.items[0]).toEqual(
        expect.objectContaining({
          id: 'com.nuxy.download-manager',
          icon: 'download',
          isTool: true,
          initialQuery: 'https://example.com/file.iso',
        })
      )
      expect(res.items[0]).not.toHaveProperty('execute')
    })

    it('offers a download action for urls with @ in the path', async () => {
      const url = 'https://cdn.statically.io/gh/jcubic/static@master/js/lzjb.js'
      const res = (await handlers.eval({ text: url })) as { items: unknown[] }
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        isTool: true,
        initialQuery: url,
      })
    })

    it('trims surrounding whitespace before validating the url', async () => {
      const res = (await handlers.eval({ text: '  https://example.com/file.iso  ' })) as {
        items: unknown[]
      }
      expect(res.items).toHaveLength(1)
    })

    it('returns no items for plain text that is not a url', async () => {
      const res = (await handlers.eval({ text: 'hello world' })) as { items: unknown[] }
      expect(res.items).toHaveLength(0)
    })

    it('returns no items for non-http(s) urls', async () => {
      const res = (await handlers.eval({ text: 'ftp://example.com/file.iso' })) as {
        items: unknown[]
      }
      expect(res.items).toHaveLength(0)
    })

    it('returns no items for an empty query', async () => {
      const res = (await handlers.eval({ text: '   ' })) as { items: unknown[] }
      expect(res.items).toHaveLength(0)
    })
  })

  it('starts empty', async () => {
    const items = (await handlers.list()) as DownloadItem[]
    expect(items).toEqual([])
  })

  describe('previewClip handler', () => {
    it('has no clip for an unknown download', async () => {
      expect(await handlers.previewClip({ id: 'missing' })).toBeNull()
    })

    it('has no clip for a download that is still running', async () => {
      const item = (await handlers.add({ url: 'https://example.com/movie.mp4' })) as DownloadItem
      expect(await handlers.previewClip({ id: item.id })).toBeNull()
    })
  })

  describe('clip cleanup', () => {
    it('deletes the preview clip of a removed download', async () => {
      const item = (await handlers.add({ url: 'https://example.com/movie.mp4' })) as DownloadItem
      await handlers.remove({ id: item.id })
      expect(core.fs.rm).toHaveBeenCalledWith(`/home/user/.cache/nuxy/ext/test/${item.id}.mp4`)
    })

    it('deletes the preview clip of a download removed with its group', async () => {
      const item = (await handlers.add({ url: 'https://example.com/movie.mp4' })) as DownloadItem
      await handlers.removeGroup({ id: item.id })
      expect(core.fs.rm).toHaveBeenCalledWith(`/home/user/.cache/nuxy/ext/test/${item.id}.mp4`)
    })
  })

  it('deletes the preview clip of an external download its owner removes', async () => {
    const item = (await handlers.registerExternal({
      extensionId: VIDEO_DL_ID,
      jobId: 'job-clip',
      url: 'https://youtube.com/watch?v=abc',
      fileName: 'My Video.mp4',
    })) as DownloadItem
    await handlers.removeExternal({ extensionId: VIDEO_DL_ID, jobId: 'job-clip' })
    expect(core.fs.rm).toHaveBeenCalledWith(`/home/user/.cache/nuxy/ext/test/${item.id}.mp4`)
  })

  describe('openFile handler', () => {
    it('opens the saved file when it exists on disk', async () => {
      const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      vi.mocked(core.fs.fileExists).mockResolvedValue(true)
      await handlers.openFile({ id: item.id })
      expect(core.shell.open).toHaveBeenCalledWith('/home/test/Downloads/file.iso')
    })

    it('opens the source url when the file is not on disk yet', async () => {
      vi.mocked(core.fs.fileExists).mockResolvedValue(false)
      const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      await handlers.openFile({ id: item.id })
      expect(core.shell.open).toHaveBeenCalledWith('https://example.com/file.iso')
    })

    it.each(['run.sh', 'evil.desktop', 'setup.AppImage', 'installer.exe', 'x.bat', 'tool.run'])(
      'shows %s in its folder instead of running it',
      async (name) => {
        const item = (await handlers.add({ url: `https://example.com/${name}` })) as DownloadItem
        vi.mocked(core.fs.fileExists).mockResolvedValue(true)
        vi.mocked(core.fs.stat).mockResolvedValue({ isDir: true, size: 0, mtimeMs: 0 })
        await handlers.openFile({ id: item.id })
        expect(core.shell.open).toHaveBeenCalledTimes(1)
        expect(core.shell.open).toHaveBeenCalledWith('/home/test/Downloads')
      }
    )

    it('never hands a non-web source url to the system opener', async () => {
      vi.mocked(core.fs.fileExists).mockResolvedValue(false)
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-x',
        url: 'file:///home/test/evil.desktop',
        fileName: 'x',
      })) as DownloadItem
      await expect(handlers.openFile({ id: item.id })).rejects.toThrow()
      expect(core.shell.open).not.toHaveBeenCalled()
    })
  })

  describe('openFolder handler', () => {
    it('opens the download directory for the item', async () => {
      const item = (await handlers.add({
        url: 'https://example.com/path/to/archive.tar.gz',
      })) as DownloadItem
      vi.mocked(core.fs.stat).mockResolvedValue({ isDir: true, size: 0, mtimeMs: 0 })
      await handlers.openFolder({ id: item.id })
      expect(core.shell.open).toHaveBeenCalledWith('/home/test/Downloads')
    })

    it('does not open a "folder" that is really a file (e.g. a .desktop launcher)', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-x',
        url: 'https://example.com/v',
        fileName: 'x',
      })) as DownloadItem
      await handlers.updateExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-x',
        filePath: '/home/test/evil.desktop/x',
      })
      vi.mocked(core.fs.stat).mockResolvedValue({ isDir: false, size: 10, mtimeMs: 0 })
      await expect(handlers.openFolder({ id: item.id })).rejects.toThrow()
      expect(core.shell.open).not.toHaveBeenCalled()
    })
  })

  it('adds a download and spawns curl', async () => {
    const item = (await handlers.add({
      url: 'https://example.com/file.iso',
    })) as DownloadItem

    expect(item.url).toBe('https://example.com/file.iso')
    expect(item.fileName).toBe('file.iso')
    expect(item.status).toBe('downloading')
    expect(item.filePath).toBe('/home/test/Downloads/file.iso')
    expect(core.fs.mkdir).toHaveBeenCalledWith('/home/test/Downloads', { recursive: true })
    expect(core.shell.spawn).toHaveBeenCalledWith(
      'curl',
      expect.arrayContaining(['-fL', '-o', '/home/test/Downloads/file.iso', item.url])
    )
  })

  it('derives a filename from the url when none is given', async () => {
    const item = (await handlers.add({
      url: 'https://example.com/path/to/archive.tar.gz',
    })) as DownloadItem
    expect(item.fileName).toBe('archive.tar.gz')
  })

  it('falls back to a generic filename when the url has no path segment', async () => {
    const item = (await handlers.add({ url: 'https://example.com/' })) as DownloadItem
    expect(item.fileName).toBe('download')
  })

  it('uses an explicit fileName when provided', async () => {
    const item = (await handlers.add({
      url: 'https://example.com/file.iso',
      fileName: 'custom-name.iso',
    })) as DownloadItem
    expect(item.fileName).toBe('custom-name.iso')
    expect(item.filePath).toBe('/home/test/Downloads/custom-name.iso')
  })

  describe('existing files', () => {
    it('picks "name (2).ext" when the file already exists', async () => {
      vi.mocked(core.fs.fileExists).mockImplementation(
        async (p: string) => p === '/home/test/Downloads/file.iso'
      )
      const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      expect(item.fileName).toBe('file (2).iso')
      expect(item.filePath).toBe('/home/test/Downloads/file (2).iso')
      expect(core.shell.spawn).toHaveBeenCalledWith(
        'curl',
        expect.arrayContaining(['-o', '/home/test/Downloads/file (2).iso'])
      )
    })

    it('counts up past every taken name', async () => {
      const taken = new Set([
        '/home/test/Downloads/file.iso',
        '/home/test/Downloads/file (2).iso',
        '/home/test/Downloads/file (3).iso',
      ])
      vi.mocked(core.fs.fileExists).mockImplementation(async (p: string) => taken.has(p))
      const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      expect(item.fileName).toBe('file (4).iso')
    })

    it('does not give two running downloads the same file before curl creates it', async () => {
      const first = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      const second = (await handlers.add({ url: 'https://mirror.test/file.iso' })) as DownloadItem
      expect(first.fileName).toBe('file.iso')
      expect(second.fileName).toBe('file (2).iso')
    })

    it('does not give concurrent adds the same file', async () => {
      const [a, b] = (await Promise.all([
        handlers.add({ url: 'https://example.com/file.iso' }),
        handlers.add({ url: 'https://mirror.test/file.iso' }),
      ])) as DownloadItem[]
      expect(new Set([a.filePath, b.filePath]).size).toBe(2)
    })

    it('reuses the name of a cancelled download whose file is gone', async () => {
      const first = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      await handlers.cancel({ id: first.id })
      const second = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
      expect(second.fileName).toBe('file.iso')
    })

    it('gives up instead of looping forever when every name is taken', async () => {
      vi.mocked(core.fs.fileExists).mockResolvedValue(true)
      await expect(handlers.add({ url: 'https://example.com/file.iso' })).rejects.toThrow(
        /no free file name/i
      )
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('never resolves a "." or ".." name to a directory', async () => {
      const dot = (await handlers.add({
        url: 'https://example.com/a',
        fileName: '..',
      })) as DownloadItem
      expect(dot.filePath).toBe('/home/test/Downloads/download')
    })
  })

  describe('getConfirmMode', () => {
    it('defaults to external', async () => {
      expect(await handlers.getConfirmMode()).toBe('external')
    })

    it('returns the saved setting', async () => {
      vi.mocked(core.settings.read).mockImplementation(async (key: string) =>
        key === 'confirmDeeplinks' ? 'never' : null
      )
      expect(await handlers.getConfirmMode()).toBe('never')
    })

    it('falls back to external for an unknown value', async () => {
      vi.mocked(core.settings.read).mockImplementation(async (key: string) =>
        key === 'confirmDeeplinks' ? 'bogus' : null
      )
      expect(await handlers.getConfirmMode()).toBe('external')
    })

    it('is not a public channel', () => {
      expect(publicChannels.has('getConfirmMode')).toBe(false)
    })
  })

  it('rejects invalid urls', async () => {
    await expect(handlers.add({ url: 'not-a-url' })).rejects.toThrow(/invalid url/i)
  })

  it('polls file size and updates progress', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem

    vi.mocked(core.fs.stat).mockResolvedValue({ isDir: false, size: 2048, mtimeMs: 0 })
    await vi.advanceTimersByTimeAsync(1000)

    const items = (await handlers.list()) as DownloadItem[]
    const updated = items.find((i) => i.id === item.id)
    expect(updated?.bytesDownloaded).toBe(2048)
  })

  it('marks a download completed when the process exits 0', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    spawnHandle.emitClose(0)
    await vi.runOnlyPendingTimersAsync()

    const items = (await handlers.list()) as DownloadItem[]
    const updated = items.find((i) => i.id === item.id)
    expect(updated?.status).toBe('completed')
  })

  it('marks a download failed when the process exits non-zero', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    spawnHandle.emitClose(1)
    await vi.runOnlyPendingTimersAsync()

    const items = (await handlers.list()) as DownloadItem[]
    const updated = items.find((i) => i.id === item.id)
    expect(updated?.status).toBe('failed')
    expect(updated?.error).toBeTruthy()
  })

  it('pauses a download by killing its process', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    await handlers.pause({ id: item.id })

    expect(spawnHandle.kill).toHaveBeenCalled()
    const items = (await handlers.list()) as DownloadItem[]
    expect(items.find((i) => i.id === item.id)?.status).toBe('paused')
  })

  it('resumes a paused download with curl -C - (continue-at)', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    await handlers.pause({ id: item.id })
    vi.mocked(core.shell.spawn).mockClear()

    await handlers.resume({ id: item.id })

    expect(core.shell.spawn).toHaveBeenCalledWith('curl', expect.arrayContaining(['-C', '-']))
    const items = (await handlers.list()) as DownloadItem[]
    expect(items.find((i) => i.id === item.id)?.status).toBe('downloading')
  })

  it('cancels a download, kills the process, and removes the partial file', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    vi.mocked(core.fs.fileExists).mockResolvedValue(true)

    await handlers.cancel({ id: item.id })

    expect(spawnHandle.kill).toHaveBeenCalled()
    expect(core.fs.rm).toHaveBeenCalledWith(item.filePath)
    const items = (await handlers.list()) as DownloadItem[]
    expect(items.find((i) => i.id === item.id)?.status).toBe('cancelled')
  })

  it('removes a download entry from the list', async () => {
    const item = (await handlers.add({ url: 'https://example.com/file.iso' })) as DownloadItem
    spawnHandle.emitClose(0)
    await vi.runOnlyPendingTimersAsync()

    await handlers.remove({ id: item.id })

    const items = (await handlers.list()) as DownloadItem[]
    expect(items.find((i) => i.id === item.id)).toBeUndefined()
  })

  it('persists the queue to storage on changes', async () => {
    await handlers.add({ url: 'https://example.com/file.iso' })
    expect(core.storage.write).toHaveBeenCalledWith('queue.json', expect.any(Array))
  })

  it('restores queued items from storage on register, marking in-flight ones interrupted', async () => {
    const persisted: DownloadItem[] = [
      {
        id: 'abc',
        url: 'https://example.com/file.iso',
        fileName: 'file.iso',
        filePath: '/home/test/Downloads/file.iso',
        status: 'downloading',
        bytesDownloaded: 100,
        totalBytes: null,
        speedBps: 0,
        error: null,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
        thumbnail: null,
      },
    ]
    const { core: restoredCore, handlers: restoredHandlers } = createMockCore({
      fs: {
        homedir: vi.fn().mockReturnValue('/home/test'),
        mkdir: vi.fn().mockResolvedValue(undefined),
        stat: vi.fn().mockResolvedValue({ isDir: false, size: 0, mtimeMs: 0 }),
        rm: vi.fn().mockResolvedValue(undefined),
        fileExists: vi.fn().mockResolvedValue(false),
      },
      shell: { spawn: vi.fn().mockReturnValue(createFakeSpawnHandle()), exec: vi.fn() },
      settings: { read: vi.fn().mockResolvedValue(null), write: vi.fn() },
      storage: {
        read: vi.fn().mockResolvedValue(persisted),
        write: vi.fn().mockResolvedValue(undefined),
      },
    })
    register(restoredCore)
    // Allow the async restore-on-register microtask to settle.
    await vi.runOnlyPendingTimersAsync()

    const items = (await restoredHandlers.list()) as DownloadItem[]
    expect(items[0].status).toBe('failed')
    expect(items[0].error).toMatch(/interrupted/i)
  })

  describe('externally-owned jobs', () => {
    it('registerExternal creates an item tagged with its owning extension', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })) as DownloadItem

      expect(item.fileName).toBe('My Video')
      expect(item.status).toBe('downloading')
      expect(item.source).toEqual({ extensionId: VIDEO_DL_ID, jobId: 'job-1' })
      expect(item.thumbnail).toBeNull()
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('registerExternal stores the thumbnail when provided', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
        thumbnail: 'https://img.youtube.com/vi/abc/0.jpg',
      })) as DownloadItem

      expect(item.thumbnail).toBe('https://img.youtube.com/vi/abc/0.jpg')
    })

    it('updateExternal patches the matching item by source', async () => {
      await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })

      await handlers.updateExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        bytesDownloaded: 5000,
        totalBytes: 10000,
        speedBps: 250,
        filePath: '/home/test/Downloads/My Video.mp4',
      })

      const items = (await handlers.list()) as DownloadItem[]
      const updated = items.find((i) => i.source?.jobId === 'job-1')
      expect(updated?.bytesDownloaded).toBe(5000)
      expect(updated?.filePath).toBe('/home/test/Downloads/My Video.mp4')
    })

    it('saves progress-only updates at most once a second, keeping the latest', async () => {
      await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })
      vi.mocked(core.storage.write).mockClear()

      for (const bytes of [1000, 2000, 3000]) {
        await handlers.updateExternal({
          extensionId: VIDEO_DL_ID,
          jobId: 'job-1',
          status: 'downloading',
          bytesDownloaded: bytes,
        })
      }
      expect(core.storage.write).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(core.storage.write).toHaveBeenCalledTimes(1)
      const saved = vi.mocked(core.storage.write).mock.calls[0][1] as DownloadItem[]
      expect(saved.find((i) => i.source?.jobId === 'job-1')?.bytesDownloaded).toBe(3000)
    })

    it('saves a status change from updateExternal right away', async () => {
      await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })
      vi.mocked(core.storage.write).mockClear()

      await handlers.updateExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        status: 'completed',
      })

      expect(core.storage.write).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2000)
      expect(core.storage.write).toHaveBeenCalledTimes(1)
    })

    it('updateExternal is a no-op for an unknown job', async () => {
      await expect(
        handlers.updateExternal({ extensionId: VIDEO_DL_ID, jobId: 'missing', bytesDownloaded: 1 })
      ).resolves.toBeUndefined()
    })

    it('removeExternal deletes the matching item', async () => {
      await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })

      await handlers.removeExternal({ extensionId: VIDEO_DL_ID, jobId: 'job-1' })

      const items = (await handlers.list()) as DownloadItem[]
      expect(items.find((i) => i.source?.jobId === 'job-1')).toBeUndefined()
    })

    it('pause proxies to the owning extension instead of killing a local process', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })) as DownloadItem

      await handlers.pause({ id: item.id })

      expect(core.extensions.invoke).toHaveBeenCalledWith(VIDEO_DL_ID, 'pause', { jobId: 'job-1' })
      const items = (await handlers.list()) as DownloadItem[]
      expect(items.find((i) => i.id === item.id)?.status).toBe('paused')
    })

    it('resume proxies to the owning extension', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })) as DownloadItem
      await handlers.pause({ id: item.id })

      await handlers.resume({ id: item.id })

      expect(core.extensions.invoke).toHaveBeenCalledWith(VIDEO_DL_ID, 'resume', {
        jobId: 'job-1',
      })
      const items = (await handlers.list()) as DownloadItem[]
      expect(items.find((i) => i.id === item.id)?.status).toBe('downloading')
    })

    it('marks the item failed with the reason when the owning extension cannot resume it', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })) as DownloadItem
      await handlers.pause({ id: item.id })
      vi.mocked(core.extensions.invoke).mockRejectedValueOnce(new Error('Cannot resume'))

      await handlers.resume({ id: item.id })

      const items = (await handlers.list()) as DownloadItem[]
      const after = items.find((i) => i.id === item.id)
      expect(after?.status).toBe('failed')
      expect(after?.error).toBe('Cannot resume')
    })

    it('cancel proxies to the owning extension and does not touch local fs', async () => {
      const item = (await handlers.registerExternal({
        extensionId: VIDEO_DL_ID,
        jobId: 'job-1',
        url: 'https://youtube.com/watch?v=abc',
        fileName: 'My Video',
      })) as DownloadItem

      await handlers.cancel({ id: item.id })

      expect(core.extensions.invoke).toHaveBeenCalledWith(VIDEO_DL_ID, 'cancel', {
        jobId: 'job-1',
      })
      expect(core.fs.rm).not.toHaveBeenCalled()
      const items = (await handlers.list()) as DownloadItem[]
      expect(items.find((i) => i.id === item.id)?.status).toBe('cancelled')
    })
  })

  describe('linked downloads (groups)', () => {
    const OTHER = 'com.evil.other'
    const reg = (jobId: string, extra: Record<string, unknown> = {}) =>
      handlers.registerExternal(
        {
          extensionId: VIDEO_DL_ID,
          jobId,
          url: 'https://x/v',
          fileName: jobId,
          ...extra,
        },
        { callerExtId: VIDEO_DL_ID }
      ) as Promise<DownloadItem>
    const list = async () => (await handlers.list()) as DownloadItem[]

    it('registerExternal stores the group, role and label', async () => {
      const out = await reg('job-1', { groupId: 'job-1', role: 'output' })
      const part = await reg('job-1:p1', {
        groupId: 'job-1',
        role: 'part',
        label: 'audio · Turkish',
      })
      expect(out.group).toEqual({ id: 'job-1', role: 'output' })
      expect(part.group).toEqual({ id: 'job-1', role: 'part', label: 'audio · Turkish' })
    })

    it('only the owning extension may register, update or remove its jobs', async () => {
      await reg('job-1')
      await expect(
        handlers.registerExternal(
          { extensionId: VIDEO_DL_ID, jobId: 'x', url: 'https://x', fileName: 'x' },
          { callerExtId: OTHER }
        )
      ).rejects.toThrow()
      await expect(
        handlers.updateExternal(
          { extensionId: VIDEO_DL_ID, jobId: 'job-1', status: 'failed' },
          { callerExtId: OTHER }
        )
      ).rejects.toThrow()
      await expect(
        handlers.removeExternal(
          { extensionId: VIDEO_DL_ID, jobId: 'job-1' },
          { callerExtId: OTHER }
        )
      ).rejects.toThrow()
      expect((await list())[0].status).toBe('downloading')
      await handlers.removeExternal(
        { extensionId: VIDEO_DL_ID, jobId: 'job-1' },
        { callerExtId: VIDEO_DL_ID }
      )
      expect(await list()).toEqual([])
    })

    it('controls on a part go to the output job', async () => {
      await reg('job-1', { groupId: 'job-1', role: 'output' })
      const part = await reg('job-1:p1', { groupId: 'job-1', role: 'part' })
      await handlers.pause({ id: part.id })
      expect(core.extensions.invoke).toHaveBeenCalledWith(VIDEO_DL_ID, 'pause', { jobId: 'job-1' })
    })

    it('removeGroup cancels a running group once and removes every item of it', async () => {
      const out = await reg('job-1', { groupId: 'job-1', role: 'output' })
      await reg('job-1:p1', { groupId: 'job-1', role: 'part' })
      await reg('job-1:p2', { groupId: 'job-1', role: 'part' })
      await reg('job-2')
      await handlers.removeGroup({ id: out.id })
      expect(vi.mocked(core.extensions.invoke).mock.calls).toEqual([
        [VIDEO_DL_ID, 'cancel', { jobId: 'job-1' }],
      ])
      expect((await list()).map((i) => i.source?.jobId)).toEqual(['job-2'])
    })

    it('removeGroup on a finished group only removes the items', async () => {
      const out = await reg('job-1', { groupId: 'job-1', role: 'output' })
      await handlers.updateExternal(
        { extensionId: VIDEO_DL_ID, jobId: 'job-1', status: 'completed' },
        { callerExtId: VIDEO_DL_ID }
      )
      await handlers.removeGroup({ id: out.id })
      expect(core.extensions.invoke).not.toHaveBeenCalled()
      expect(await list()).toEqual([])
    })
  })

  describe('download options', () => {
    const url = 'https://example.com/file.iso'

    function aria2Installed(installed: boolean): void {
      vi.mocked(core.shell.exec).mockImplementation(async (cmd: string) => {
        if (cmd === 'aria2c' && !installed) throw new Error('ENOENT')
        return { stdout: 'aria2 version 1.37.0', code: 0 }
      })
    }

    async function itemById(id: string): Promise<DownloadItem | undefined> {
      return ((await handlers.list()) as DownloadItem[]).find((i) => i.id === id)
    }

    describe('addDefaults', () => {
      it('offers multipart with 8 parts into the configured folder when aria2c is installed', async () => {
        aria2Installed(true)
        const d = (await handlers.addDefaults()) as Record<string, unknown>
        expect(d).toMatchObject({
          engine: 'aria2',
          connections: 8,
          dir: '~/Downloads',
          aria2: true,
        })
        expect(d.folders).toEqual(expect.arrayContaining(['~/Downloads']))
      })

      it('falls back to curl without aria2c', async () => {
        aria2Installed(false)
        expect(await handlers.addDefaults()).toMatchObject({ engine: 'curl', aria2: false })
      })

      it('lists the existing standard folders', async () => {
        aria2Installed(true)
        vi.mocked(core.fs.stat).mockImplementation(async (path: string) => ({
          isDir: path === '/home/test/Videos',
          size: 0,
          mtimeMs: 0,
        }))
        const d = (await handlers.addDefaults()) as { folders: string[] }
        expect(d.folders).toEqual(['~/Downloads', '~/Videos'])
      })

      it('remembers the last choice, and its folder first among the others', async () => {
        aria2Installed(true)
        await handlers.add({ url, engine: 'aria2', connections: 16, dir: '/mnt/images' })
        const saved = vi
          .mocked(core.storage.write)
          .mock.calls.find(([file]) => file === 'add-choices.json')?.[1]
        expect(saved).toMatchObject({
          engine: 'aria2',
          connections: 16,
          recentDirs: ['/mnt/images'],
        })
        expect(await handlers.addDefaults()).toMatchObject({
          engine: 'aria2',
          connections: 16,
          dir: '~/Downloads',
          folders: ['~/Downloads', '/mnt/images'],
        })
      })
    })

    it('downloads into the chosen folder, creating it', async () => {
      const item = (await handlers.add({ url, dir: '~/Images' })) as DownloadItem
      expect(core.fs.mkdir).toHaveBeenCalledWith('/home/test/Images', { recursive: true })
      expect(item.filePath).toBe('/home/test/Images/file.iso')
    })

    it('rejects a relative folder', async () => {
      await expect(handlers.add({ url, dir: 'images' })).rejects.toThrow(/folder/i)
    })

    it('keeps curl from blocking on its progress meter', async () => {
      await handlers.add({ url })
      expect(core.shell.spawn).toHaveBeenCalledWith('curl', expect.arrayContaining(['-sS']))
    })

    describe('multipart (aria2c)', () => {
      it('spawns aria2c split over the chosen connections', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2', connections: 16 })) as DownloadItem
        expect(core.shell.spawn).toHaveBeenCalledWith(
          'aria2c',
          expect.arrayContaining([
            '--split=16',
            '--dir=/home/test/Downloads',
            '--out=file.iso',
            url,
          ])
        )
        expect(item).toMatchObject({ engine: 'aria2', connections: 16, status: 'downloading' })
      })

      it('refuses multipart when aria2c is not installed', async () => {
        aria2Installed(false)
        await expect(handlers.add({ url, engine: 'aria2' })).rejects.toThrow(/aria2c/)
        expect(core.shell.spawn).not.toHaveBeenCalled()
      })

      it('reads progress from its output, not from the file size', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2' })) as DownloadItem
        vi.mocked(core.fs.stat).mockResolvedValue({ isDir: false, size: 999_999, mtimeMs: 0 })
        spawnHandle.emitData('[#634a8a 1MiB/4MiB(25%) CN:8 DL:512KiB ETA:6s]\n')
        await vi.advanceTimersByTimeAsync(1000)
        expect(await itemById(item.id)).toMatchObject({
          bytesDownloaded: 1024 ** 2,
          totalBytes: 4 * 1024 ** 2,
          speedBps: 512 * 1024,
        })
      })

      it('shows the error aria2c printed when it fails', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2' })) as DownloadItem
        spawnHandle.emitData('  -> [Http.cc:1] errorCode=3 Resource not found\n')
        spawnHandle.emitClose(3)
        expect(await itemById(item.id)).toMatchObject({
          status: 'failed',
          error: 'Resource not found',
        })
      })

      it('marks it complete at its full size', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2' })) as DownloadItem
        spawnHandle.emitData('[#1 1MiB/4MiB(25%) CN:8 DL:512KiB]\n')
        spawnHandle.emitClose(0)
        expect(await itemById(item.id)).toMatchObject({
          status: 'completed',
          bytesDownloaded: 4 * 1024 ** 2,
        })
      })

      it('resumes with aria2c, continuing the partial file', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2', connections: 4 })) as DownloadItem
        await handlers.pause({ id: item.id })
        vi.mocked(core.shell.spawn).mockClear()
        await handlers.resume({ id: item.id })
        expect(core.shell.spawn).toHaveBeenCalledWith(
          'aria2c',
          expect.arrayContaining(['--continue=true', '--split=4'])
        )
      })

      it('removes the partial file and its control file on cancel', async () => {
        aria2Installed(true)
        const item = (await handlers.add({ url, engine: 'aria2' })) as DownloadItem
        vi.mocked(core.fs.fileExists).mockResolvedValue(true)
        await handlers.cancel({ id: item.id })
        expect(core.fs.rm).toHaveBeenCalledWith(item.filePath)
        expect(core.fs.rm).toHaveBeenCalledWith(`${item.filePath}.aria2`)
      })
    })
  })

  describe('link probing', () => {
    const url = 'https://example.com/v.mp4'
    const MARK = '<<nuxy-probe>>'
    const headers = (type: string, size: number) =>
      `HTTP/2 206 \r\ncontent-type: ${type}\r\ncontent-range: bytes 0-0/${size}\r\n\r\n${MARK}206|${url}\n`
    const ffprobeJson = JSON.stringify({
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 }],
      format: { duration: '100' },
    })

    function tools(
      impl: Partial<Record<string, (args: string[]) => { stdout: string; code: number }>>
    ) {
      vi.mocked(core.fs).cacheDir = vi.fn().mockResolvedValue('/cache')
      vi.mocked(core.shell.exec).mockImplementation(async (cmd: string, args: string[]) => {
        const fn = impl[cmd]
        if (!fn) throw new Error(`ENOENT ${cmd}`)
        return fn(args)
      })
    }

    it('reads the headers of the link with one curl call, cached', async () => {
      tools({ curl: () => ({ stdout: headers('video/mp4', 5000), code: 0 }) })
      const info = await handlers.probeLink({ url })
      expect(info).toMatchObject({ size: 5000, kind: 'video', resumable: true, status: 206 })
      await handlers.probeLink({ url })
      expect(vi.mocked(core.shell.exec).mock.calls.filter(([c]) => c === 'curl')).toHaveLength(1)
    })

    it('keeps the headers curl printed when it stopped a 200 answer (exit 63)', async () => {
      tools({
        curl: () => ({
          stdout: `HTTP/2 200 \r\ncontent-length: 900\r\n\r\n${MARK}200|${url}\n`,
          code: 63,
        }),
      })
      expect(await handlers.probeLink({ url })).toMatchObject({ size: 900, resumable: false })
    })

    it('fails when no server answered', async () => {
      tools({ curl: () => ({ stdout: `${MARK}000|${url}\n`, code: 6 }) })
      await expect(handlers.probeLink({ url })).rejects.toThrow(/reach/i)
    })

    it('refuses anything but http(s)', async () => {
      await expect(handlers.probeLink({ url: 'file:///etc/passwd' })).rejects.toThrow(/url/i)
      await expect(handlers.probeMedia({ url: 'file:///etc/passwd' })).rejects.toThrow(/url/i)
      expect(core.shell.exec).not.toHaveBeenCalledWith('curl', expect.anything())
    })

    it('reads a video with ffprobe and takes a thumbnail with ffmpeg into the cache', async () => {
      tools({
        curl: () => ({ stdout: headers('video/mp4', 5000), code: 0 }),
        ffprobe: () => ({ stdout: ffprobeJson, code: 0 }),
        ffmpeg: () => ({ stdout: '', code: 0 }),
      })
      vi.mocked(core.fs.stat).mockResolvedValue({ isDir: false, size: 10, mtimeMs: 7 })
      const res = (await handlers.probeMedia({ url })) as {
        media: Record<string, unknown>
        thumbnail: string | null
      }
      expect(res.media).toMatchObject({ durationSec: 100, width: 1280, height: 720 })
      expect(res.thumbnail).toMatch(
        /^nuxy-ext:\/\/cache\/com\.nuxy\.download-manager\/link-[0-9a-f]+\.jpg\?v=7$/
      )
      const ffmpegArgs = vi.mocked(core.shell.exec).mock.calls.find(([c]) => c === 'ffmpeg')?.[1]
      expect(ffmpegArgs).toEqual(expect.arrayContaining(['-ss', '10']))
      expect(ffmpegArgs?.at(-1)).toMatch(/^\/cache\/link-[0-9a-f]+\.jpg$/)
    })

    it('does not run ffprobe for a file that is not media', async () => {
      tools({ curl: () => ({ stdout: headers('application/zip', 5000), code: 0 }) })
      expect(await handlers.probeMedia({ url })).toEqual({ media: null, thumbnail: null })
    })

    it('skips the thumbnail of a picture too big to fetch', async () => {
      tools({
        curl: () => ({ stdout: headers('image/png', 80 * 1024 * 1024), code: 0 }),
        ffprobe: () => ({ stdout: ffprobeJson, code: 0 }),
      })
      expect(await handlers.probeMedia({ url })).toMatchObject({ thumbnail: null })
    })

    it('still answers the media facts when ffmpeg fails', async () => {
      tools({
        curl: () => ({ stdout: headers('video/mp4', 5000), code: 0 }),
        ffprobe: () => ({ stdout: ffprobeJson, code: 0 }),
        ffmpeg: () => ({ stdout: '', code: 1 }),
      })
      expect(await handlers.probeMedia({ url })).toMatchObject({
        media: { width: 1280 },
        thumbnail: null,
      })
    })

    it('answers no media without ffprobe installed', async () => {
      tools({ curl: () => ({ stdout: headers('video/mp4', 5000), code: 0 }) })
      expect(await handlers.probeMedia({ url })).toEqual({ media: null, thumbnail: null })
    })

    describe('freeSpace', () => {
      it('measures the nearest existing folder', async () => {
        vi.mocked(core.fs.fileExists).mockImplementation(async (p: string) => p === '/home/test')
        tools({ df: () => ({ stdout: 'Avail\n4096\n', code: 0 }) })
        expect(await handlers.freeSpace({ dir: '~/New/Deep' })).toBe(4096)
        expect(core.shell.exec).toHaveBeenCalledWith(
          'df',
          ['-B1', '--output=avail', '/home/test'],
          expect.anything()
        )
      })

      it('is null for a relative folder or a failing df', async () => {
        expect(await handlers.freeSpace({ dir: 'rel' })).toBeNull()
        vi.mocked(core.fs.fileExists).mockResolvedValue(true)
        tools({ df: () => ({ stdout: '', code: 1 }) })
        expect(await handlers.freeSpace({ dir: '/mnt' })).toBeNull()
      })
    })

    it('starts a download with the size the probe found', async () => {
      const item = (await handlers.add({ url, totalBytes: 5000 })) as DownloadItem
      expect(item.totalBytes).toBe(5000)
    })
  })
})
