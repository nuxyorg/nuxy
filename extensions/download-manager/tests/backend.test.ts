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
}

function createFakeSpawnHandle(): FakeSpawnHandle {
  let closeHandler: ((code: number | null) => void) | null = null
  return {
    onData: () => {},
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

  it('exposes the external-job channels publicly, matching manifest.ipc.public', () => {
    expect(publicChannels).toEqual(
      new Set(['registerExternal', 'updateExternal', 'removeExternal'])
    )
  })

  describe('eval handler', () => {
    it('offers a download action item when the query is an http(s) url', async () => {
      const res = (await handlers.eval({ text: 'https://example.com/file.iso' })) as {
        items: unknown[]
      }
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'com.nuxy.download-manager',
        execute: {
          channel: 'add_from_provider',
          payload: { url: 'https://example.com/file.iso' },
        },
      })
    })

    it('offers a download action for urls with @ in the path', async () => {
      const url = 'https://cdn.statically.io/gh/jcubic/static@master/js/lzjb.js'
      const res = (await handlers.eval({ text: url })) as { items: unknown[] }
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        execute: { channel: 'add_from_provider', payload: { url } },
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

  describe('add_from_provider handler', () => {
    it('queues the download and returns a navigation target for the shell', async () => {
      const url = 'https://cdn.statically.io/gh/jcubic/static@master/js/lzjb.js'
      const res = (await handlers.add_from_provider({ url })) as { toolId: string; query: string }
      expect(res).toEqual({ toolId: 'com.nuxy.download-manager', query: '' })
      expect(core.shell.spawn).toHaveBeenCalledWith('curl', [
        '-fL',
        '-o',
        '/home/test/Downloads/lzjb.js',
        url,
      ])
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
})
