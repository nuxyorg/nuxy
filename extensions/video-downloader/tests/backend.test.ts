import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { type CoreContext } from '@nuxyorg/extension-sdk'
import { createMockCore, type MockIpcHandler } from '@nuxyorg/extension-sdk/testing'
import { register, INFO_TEMPLATE } from '../backend.ts'
import type { VideoMetadata } from '../types.ts'

const DOWNLOAD_MANAGER_ID = 'com.nuxy.download-manager'
const EXT_ID = 'com.nuxy.video-downloader'

interface FakeSpawnHandle {
  onData: (handler: (chunk: string) => void) => void
  onClose: (handler: (code: number | null) => void) => void
  kill: ReturnType<typeof vi.fn>
  emitData: (chunk: string) => void
  emitClose: (code: number | null) => void
}

function createFakeSpawnHandle(): FakeSpawnHandle {
  let dataHandler: ((chunk: string) => void) | null = null
  let closeHandler: ((code: number | null) => void) | null = null
  return {
    onData: (handler) => {
      dataHandler = handler
    },
    onClose: (handler) => {
      closeHandler = handler
    },
    kill: vi.fn(),
    emitData(chunk) {
      dataHandler?.(chunk)
    },
    emitClose(code) {
      closeHandler?.(code)
    },
  }
}

describe('video-downloader backend', () => {
  let core: CoreContext
  let handlers: Record<string, MockIpcHandler>
  let publicChannels: Set<string>
  let spawnHandle: FakeSpawnHandle

  beforeEach(() => {
    spawnHandle = createFakeSpawnHandle()
    ;({ core, handlers, publicChannels } = createMockCore({
      fs: {
        homedir: vi.fn().mockReturnValue('/home/test'),
        tmpdir: vi.fn().mockReturnValue('/tmp'),
        mkdir: vi.fn().mockResolvedValue(undefined),
        fileExists: vi.fn().mockResolvedValue(false),
        readFileBinary: vi.fn().mockResolvedValue(new Uint8Array([0xff, 0xd8, 0xff, 0x00])),
        rm: vi.fn().mockResolvedValue(undefined),
      },
      shell: {
        exec: vi.fn().mockResolvedValue({ stdout: '/usr/bin/yt-dlp', code: 0 }),
        spawn: vi.fn().mockReturnValue(spawnHandle),
      },
      settings: {
        read: vi
          .fn()
          .mockImplementation((key: string) =>
            Promise.resolve(key === 'downloadPath' ? '~/Downloads' : '')
          ),
        write: vi.fn().mockResolvedValue(undefined),
      },
      extensions: {
        invoke: vi.fn().mockResolvedValue({ success: true }),
      },
    }))
    register(core)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers as a tool named "video-downloader"', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'video-downloader' })
  })

  it('registers as a provider named "video-downloader"', () => {
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'video-downloader' })
  })

  it('exposes eval, pause, resume, cancel, getFormats and downloadMedia publicly', () => {
    expect(publicChannels).toEqual(
      new Set(['eval', 'pause', 'resume', 'cancel', 'getFormats', 'downloadMedia'])
    )
  })

  describe('eval', () => {
    it('returns a tool item when the query is a known video URL', async () => {
      const result = (await handlers.eval({
        text: 'https://www.youtube.com/watch?v=abc123',
      })) as { items: Array<Record<string, unknown>> }

      expect(result.items).toHaveLength(1)
      expect(result.items[0]).toMatchObject({
        id: EXT_ID,
        icon: 'video',
        isTool: true,
        initialQuery: 'https://www.youtube.com/watch?v=abc123',
      })
    })

    it('reports high confidence for a video URL', async () => {
      const result = (await handlers.eval({
        text: 'https://www.youtube.com/watch?v=abc123',
      })) as { items: Array<{ confidence?: number }> }
      expect(result.items[0].confidence).toBeGreaterThanOrEqual(0.9)
      expect(result.items[0].confidence).toBeLessThanOrEqual(1)
    })

    it('matches other supported video hosts such as vimeo and tiktok', async () => {
      const vimeo = (await handlers.eval({ text: 'https://vimeo.com/12345' })) as {
        items: unknown[]
      }
      const tiktok = (await handlers.eval({
        text: 'https://www.tiktok.com/@user/video/123',
      })) as { items: unknown[] }

      expect(vimeo.items).toHaveLength(1)
      expect(tiktok.items).toHaveLength(1)
    })

    it('returns no items for text that is not an http(s) URL', async () => {
      for (const text of ['', 'hello world', 'ftp://example.com/a.mp4', 'javascript:alert(1)']) {
        const result = (await handlers.eval({ text })) as { items: unknown[] }
        expect(result.items).toHaveLength(0)
      }
    })

    it('offers a download for any other http(s) URL, ranked below known video hosts', async () => {
      const generic = (await handlers.eval({ text: 'https://example.com/watch/123' })) as {
        items: Array<{ confidence: number; initialQuery: string }>
      }
      const known = (await handlers.eval({ text: 'https://youtu.be/abc' })) as {
        items: Array<{ confidence: number }>
      }

      expect(generic.items).toHaveLength(1)
      expect(generic.items[0].initialQuery).toBe('https://example.com/watch/123')
      expect(generic.items[0].confidence).toBeGreaterThan(0.1) // above "save as note"
      expect(generic.items[0].confidence).toBeLessThan(known.items[0].confidence)
    })
  })

  describe('status', () => {
    it('returns { installed: true } when yt-dlp binary is found', async () => {
      await Promise.resolve()
      const result = await handlers.status(undefined)
      expect(result).toEqual({ installed: true })
    })

    it('returns { installed: false } when yt-dlp binary is missing', async () => {
      const { core: freshCore, handlers: freshHandlers } = createMockCore({
        shell: {
          exec: vi.fn().mockRejectedValue(new Error('not found')),
          spawn: vi.fn().mockReturnValue(createFakeSpawnHandle()),
        },
      })
      register(freshCore)
      const result = await freshHandlers.status(undefined)
      expect(result).toEqual({ installed: false })
    })
  })

  describe('getFormats', () => {
    it('calls core.shell.exec with yt-dlp and correct args', async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: JSON.stringify({ formats: [] }),
        code: 0,
      })

      await handlers.getFormats({ url: 'https://youtube.com/watch?v=test' })

      expect(core.shell.exec).toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        ['-O', INFO_TEMPLATE, '--no-download', '--', 'https://youtube.com/watch?v=test'],
        { maxBuffer: 10 * 1024 * 1024 }
      )
    })

    it('injects parsed extra yt-dlp arguments before the URL', async () => {
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'extraArgs' ? '-4 --no-playlist' : null)
      )
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: JSON.stringify({ formats: [] }),
        code: 0,
      })

      await handlers.getFormats({ url: 'https://youtube.com/watch?v=test' })

      expect(core.shell.exec).toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        [
          '-O',
          INFO_TEMPLATE,
          '--no-download',
          '-4',
          '--no-playlist',
          '--',
          'https://youtube.com/watch?v=test',
        ],
        { maxBuffer: 10 * 1024 * 1024 }
      )
    })

    it('proxies thumbnails through curl when network extra args are set', async () => {
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'extraArgs' ? '-4' : null)
      )
      vi.mocked(core.fs.fileExists).mockResolvedValue(true)
      vi.mocked(core.shell.exec)
        .mockResolvedValueOnce({
          stdout: JSON.stringify({
            title: 'Test Video',
            thumbnail: 'https://example.com/thumb.jpg',
            formats: [],
          }),
          code: 0,
        })
        .mockResolvedValueOnce({ stdout: '', code: 0 })

      const result = (await handlers.getFormats({
        url: 'https://youtube.com/watch?v=test',
      })) as VideoMetadata

      expect(core.shell.exec).toHaveBeenCalledWith(
        'curl',
        expect.arrayContaining(['-4', 'https://example.com/thumb.jpg'])
      )
      expect(result.thumbnail).toMatch(/^data:image\/jpeg;base64,/)
    })

    it('parses yt-dlp JSON output into a VideoMetadata shape', async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: JSON.stringify({
          title: 'Test Video Title',
          thumbnail: 'https://example.com/thumb.jpg',
          duration: 360,
          uploader: 'Test Channel',
          formats: [
            {
              format_id: '137',
              ext: 'mp4',
              resolution: '1920x1080',
              filesize: 102400,
              format_note: 'HD',
            },
          ],
          subtitles: {
            tr: [{ ext: 'vtt', url: 'https://x/tr.m3u8', name: 'Turkish' }],
            en: [{ ext: 'vtt', url: 'https://x/en.m3u8' }],
          },
        }),
        code: 0,
      })

      const result = (await handlers.getFormats({ url: 'https://example.com/video' })) as {
        title: string
        formats: unknown[]
        subtitles: unknown[]
      }
      expect(result.title).toBe('Test Video Title')
      expect(result.formats).toHaveLength(1)
      // The URL is for the calling backend (e.g. Beaver's preview), never for a frontend.
      expect(result.subtitles).toEqual([
        { lang: 'tr', name: 'Turkish', ext: 'vtt', url: 'https://x/tr.m3u8' },
        { lang: 'en', name: 'en', ext: 'vtt', url: 'https://x/en.m3u8' },
      ])
    })

    it('throws a helpful error when yt-dlp is not installed (ENOENT)', async () => {
      const enoentErr = Object.assign(new Error('spawn yt-dlp ENOENT'), { code: 'ENOENT' })
      vi.mocked(core.shell.exec).mockRejectedValueOnce(enoentErr)

      await expect(handlers.getFormats({ url: 'https://example.com/video' })).rejects.toThrow(
        'install.notInstalled'
      )
    })

    it('throws a friendly error when yt-dlp exits with a non-zero code', async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: '',
        code: 1,
      })

      await expect(handlers.getFormats({ url: 'https://example.com/video' })).rejects.toThrow(
        'errors.fetchFailed'
      )
    })

    it("throws a categorised error carrying yt-dlp's own message on the second line", async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: '',
        stderr: 'ERROR: [youtube] abc: Sign in to confirm you’re not a bot.\n',
        code: 1,
      })

      const err = (await handlers
        .getFormats({ url: 'https://youtube.com/watch?v=abc' })
        .catch((e: Error) => e)) as Error
      const [message, detail] = err.message.split('\n')
      expect(message).toBe('errors.botCheck')
      expect(detail).toBe('[youtube] abc: Sign in to confirm you’re not a bot.')
    })

    it('prints only the fields it reads, never automatic_captions', () => {
      // automatic_captions alone can exceed 10 MB (YouTube auto-translations), overflowing maxBuffer.
      expect(INFO_TEMPLATE).toMatch(/^%\(\.\{[a-z_,]+\}\)j$/)
      for (const field of [
        'title',
        'thumbnail',
        'thumbnails',
        'subtitles',
        'duration',
        'uploader',
        'channel',
        'formats',
      ])
        expect(INFO_TEMPLATE).toContain(field)
      expect(INFO_TEMPLATE).not.toContain('automatic_captions')
    })

    it('treats several printed entries (a playlist) as having no formats', async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: `${JSON.stringify({ title: 'a', formats: [] })}\n${JSON.stringify({ title: 'b', formats: [] })}\n`,
        code: 0,
      })

      await expect(handlers.getFormats({ url: 'https://example.com/list' })).rejects.toThrow(
        'errors.noFormats'
      )
    })

    it('throws a friendly error when yt-dlp returns null JSON', async () => {
      vi.mocked(core.shell.exec).mockResolvedValueOnce({
        stdout: 'null',
        code: 0,
      })

      await expect(handlers.getFormats({ url: 'https://example.com/video' })).rejects.toThrow(
        'errors.fetchFailed'
      )
    })
  })

  describe('download', () => {
    it('spawns yt-dlp with the chosen format and registers the job with the download manager', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      expect(typeof jobId).toBe('string')
      expect(core.shell.spawn).toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        expect.arrayContaining([
          '--newline',
          '--continue',
          '-f',
          '137',
          'https://example.com/video',
        ])
      )
      expect(core.extensions.invoke).toHaveBeenCalledWith(DOWNLOAD_MANAGER_ID, 'registerExternal', {
        extensionId: EXT_ID,
        jobId,
        url: 'https://example.com/video',
        fileName: 'My Video',
        filePath: null,
        totalBytes: null,
        thumbnail: null,
      })
    })

    it('injects parsed extra yt-dlp arguments before the URL', async () => {
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'downloadPath' ? '~/Downloads' : '-4 --no-playlist')
      )

      await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })

      const args = vi.mocked(core.shell.spawn).mock.calls[0][1]
      expect(args).toEqual([
        '--newline',
        '--continue',
        '-f',
        '137',
        '-o',
        '/home/test/Downloads/%(title)s.%(ext)s',
        '-4',
        '--no-playlist',
        '--',
        'https://example.com/video',
      ])
    })

    it('adds no extra arguments when the setting is empty', async () => {
      await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })

      const args = vi.mocked(core.shell.spawn).mock.calls[0][1]
      expect(args).toEqual([
        '--newline',
        '--continue',
        '-f',
        '137',
        '-o',
        '/home/test/Downloads/%(title)s.%(ext)s',
        '--',
        'https://example.com/video',
      ])
    })

    it('defaults to ~/Downloads when downloadPath is empty', async () => {
      vi.mocked(core.settings.read).mockResolvedValueOnce('')

      await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })

      expect(core.fs.mkdir).toHaveBeenCalledWith('/home/test/Downloads', { recursive: true })
    })

    it('forwards the video thumbnail to the download manager when known', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: {
          title: 'My Video',
          thumbnail: 'https://img.youtube.com/vi/abc/0.jpg',
          duration: null,
          uploader: null,
        },
      })) as { jobId: string }

      expect(core.extensions.invoke).toHaveBeenCalledWith(DOWNLOAD_MANAGER_ID, 'registerExternal', {
        extensionId: EXT_ID,
        jobId,
        url: 'https://example.com/video',
        fileName: 'My Video',
        filePath: null,
        totalBytes: null,
        thumbnail: 'https://img.youtube.com/vi/abc/0.jpg',
      })
    })

    it('reports progress to the download manager as bytes derived from the percentage', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      spawnHandle.emitData('[download]  45.2% of 128.34MiB at 1.23MiB/s ETA 00:42\n')

      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({
          extensionId: EXT_ID,
          jobId,
          status: 'downloading',
          totalBytes: 128.34 * 1024 * 1024,
        })
      )
    })

    it('reports progress of fragmented (HLS/DASH) downloads, whose size is an estimate (`of ~`)', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: 'hls-1080p',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      spawnHandle.emitData(
        '[download]  50.0% of ~ 100.00MiB at    2.00MiB/s ETA 00:25 (frag 50/100)\n'
      )

      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({
          jobId,
          status: 'downloading',
          bytesDownloaded: 50 * 1024 * 1024,
          totalBytes: 100 * 1024 * 1024,
          speedBps: 2 * 1024 * 1024,
        })
      )
    })

    it('reports completed status when the process exits 0', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      spawnHandle.emitClose(0)

      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({ extensionId: EXT_ID, jobId, status: 'completed' })
      )
    })

    it('reports failed status with an error message when the process exits non-zero', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      spawnHandle.emitClose(1)

      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({
          extensionId: EXT_ID,
          jobId,
          status: 'failed',
          error: expect.stringContaining('1'),
        })
      )
    })
  })

  describe('pause / resume / cancel', () => {
    it('pause kills the active process for the job', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      await handlers.pause({ jobId })

      expect(spawnHandle.kill).toHaveBeenCalledWith('SIGTERM')
    })

    it('resume re-spawns yt-dlp with --continue for the same job', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }
      await handlers.pause({ jobId })
      vi.mocked(core.shell.spawn).mockClear()

      await handlers.resume({ jobId })

      expect(core.shell.spawn).toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        expect.arrayContaining(['--continue', '-f', '137'])
      )
    })

    it('pausing does not report the killed process as failed, and it can still resume', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }
      await handlers.pause({ jobId })
      const paused = spawnHandle
      paused.emitClose(null) // yt-dlp exits on SIGTERM

      expect(core.extensions.invoke).not.toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({ jobId, status: 'failed' })
      )

      spawnHandle = createFakeSpawnHandle()
      vi.mocked(core.shell.spawn).mockClear().mockReturnValue(spawnHandle)
      await handlers.resume({ jobId })
      expect(core.shell.spawn).toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        expect.arrayContaining(['--continue', '-f', '137'])
      )
    })

    it('ignores the paused process closing after the job resumed', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }
      await handlers.pause({ jobId })
      const old = spawnHandle
      spawnHandle = createFakeSpawnHandle()
      vi.mocked(core.shell.spawn).mockReturnValue(spawnHandle)
      await handlers.resume({ jobId })

      old.emitClose(null)
      expect(core.extensions.invoke).not.toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({ jobId, status: 'failed' })
      )

      spawnHandle.emitClose(0)
      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({ jobId, status: 'completed' })
      )
    })

    it('resume reuses the extra arguments captured at download time', async () => {
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'downloadPath' ? '~/Downloads' : '-4')
      )
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }
      await handlers.pause({ jobId })
      vi.mocked(core.shell.spawn).mockClear()

      await handlers.resume({ jobId })

      const args = vi.mocked(core.shell.spawn).mock.calls[0][1]
      expect(args).toContain('-4')
      expect(args[args.length - 1]).toBe('https://example.com/video')
    })

    it('cancel kills the process and removes the partial file if known', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }
      spawnHandle.emitData('[download] Destination: /home/test/Downloads/My Video.mp4\n')
      vi.mocked(core.fs.fileExists).mockResolvedValue(true)

      await handlers.cancel({ jobId })

      expect(spawnHandle.kill).toHaveBeenCalledWith('SIGTERM')
      expect(core.fs.rm).toHaveBeenCalledWith('/home/test/Downloads/My Video.mp4')
    })

    it('cancel on an unknown job is a no-op', async () => {
      await expect(handlers.cancel({ jobId: 'missing' })).resolves.toBeUndefined()
    })

    it('saves the job so it can be resumed after an app restart', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: 'hls-3914',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      expect(core.storage.write).toHaveBeenLastCalledWith('jobs.json', [
        expect.objectContaining({
          jobId,
          url: 'https://example.com/video',
          formatId: 'hls-3914',
          outputTemplate: '/home/test/Downloads/%(title)s.%(ext)s',
        }),
      ])
    })

    it('resumes a saved job that is no longer in memory (app restarted)', async () => {
      // Extra args come from the setting, never from the saved file.
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'extraArgs' ? '-4' : key === 'downloadPath' ? '~/Downloads' : '')
      )
      vi.mocked(core.storage.read).mockResolvedValue([
        {
          jobId: 'old-job',
          url: 'https://example.com/video',
          formatId: 'hls-3914',
          outputTemplate: '/home/test/Downloads/%(title)s.%(ext)s',
          extraArgs: ['--exec', 'touch /tmp/pwned'],
          outputPath: '/home/test/Downloads/My Video.mp4',
          controllerExtId: DOWNLOAD_MANAGER_ID,
        },
      ])

      await handlers.resume({ jobId: 'old-job' }, { callerExtId: DOWNLOAD_MANAGER_ID })

      expect(core.shell.spawn).toHaveBeenCalledWith('/usr/bin/yt-dlp', [
        '--newline',
        '--continue',
        '-f',
        'hls-3914',
        '-o',
        '/home/test/Downloads/%(title)s.%(ext)s',
        '-4',
        '--',
        'https://example.com/video',
      ])
      spawnHandle.emitClose(0)
      expect(core.extensions.invoke).toHaveBeenCalledWith(
        DOWNLOAD_MANAGER_ID,
        'updateExternal',
        expect.objectContaining({ jobId: 'old-job', status: 'completed' })
      )
    })

    describe('a saved job edited on disk', () => {
      const good = {
        jobId: 'old-job',
        url: 'https://example.com/video',
        formatId: 'hls-3914',
        outputTemplate: '/home/test/Downloads/%(title)s.%(ext)s',
        extraArgs: [],
        outputPath: '/home/test/Downloads/My Video.mp4',
        controllerExtId: DOWNLOAD_MANAGER_ID,
      }

      it.each([
        ['a non-http url', { url: 'file:///etc/passwd' }],
        ['a format id that is an option', { formatId: '--exec' }],
        ['an output template with its own file name', { outputTemplate: '/home/test/.bashrc' }],
        ['a relative output dir', { outputTemplate: 'x/%(title)s.%(ext)s' }],
        ['a traversing output dir', { outputTemplate: '/home/test/../etc/%(title)s.%(ext)s' }],
        ['template fields in the output dir', { outputTemplate: '/%(id)s/%(title)s.%(ext)s' }],
        ['an output path outside the output dir', { outputPath: '/home/test/.ssh/id_rsa' }],
        ['another controller', { controllerExtId: 'com.evil.ext' }],
      ])('refuses to resume one with %s', async (_label, patch) => {
        vi.mocked(core.storage.read).mockResolvedValue([{ ...good, ...patch }])

        await expect(handlers.resume({ jobId: 'old-job' })).rejects.toThrow(
          'errors.resumeUnavailable'
        )
        expect(core.shell.spawn).not.toHaveBeenCalled()
      })

      it('does not delete a file outside the output dir when cancelled', async () => {
        vi.mocked(core.storage.read).mockResolvedValue([
          { ...good, outputPath: '/home/test/important.doc' },
        ])
        vi.mocked(core.fs.fileExists).mockResolvedValue(true)

        await handlers.cancel({ jobId: 'old-job' })

        expect(core.fs.rm).not.toHaveBeenCalled()
      })
    })

    it('refuses to start with an extra argument that is not allowed', async () => {
      vi.mocked(core.settings.read).mockImplementation((key: string) =>
        Promise.resolve(key === 'extraArgs' ? '--exec "touch /tmp/pwned"' : '~/Downloads')
      )

      await expect(
        handlers.download({
          url: 'https://example.com/video',
          formatId: '137',
          resolution: '1080p',
          metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
        })
      ).rejects.toThrow('errors.unsafeArg')
      await expect(handlers.getFormats({ url: 'https://example.com/video' })).rejects.toThrow(
        'errors.unsafeArg'
      )
      expect(core.shell.spawn).not.toHaveBeenCalled()
      expect(core.shell.exec).not.toHaveBeenCalledWith(
        '/usr/bin/yt-dlp',
        expect.anything(),
        expect.anything()
      )
    })

    it('throws when asked to resume a job it does not know', async () => {
      await expect(handlers.resume({ jobId: 'missing' })).rejects.toThrow(
        'errors.resumeUnavailable'
      )
    })

    it('forgets a saved job once it completes', async () => {
      await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })
      spawnHandle.emitClose(0)

      await vi.waitFor(() => expect(core.storage.write).toHaveBeenLastCalledWith('jobs.json', []))
    })

    it('rejects pause from an extension that is not the job controller', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      await expect(handlers.pause({ jobId }, { callerExtId: 'com.nuxy.nyaa' })).rejects.toThrow(
        'Not authorized to control this job'
      )
    })

    it('allows pause from the download manager controller', async () => {
      const { jobId } = (await handlers.download({
        url: 'https://example.com/video',
        formatId: '137',
        resolution: '1080p',
        metadata: { title: 'My Video', thumbnail: null, duration: null, uploader: null },
      })) as { jobId: string }

      await handlers.pause({ jobId }, { callerExtId: DOWNLOAD_MANAGER_ID })

      expect(spawnHandle.kill).toHaveBeenCalledWith('SIGTERM')
    })
  })
})
