// cspell:words xexec
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { type CoreContext } from '@nuxyorg/extension-sdk'
import { createMockCore, type MockIpcHandler } from '@nuxyorg/extension-sdk/testing'
import { readFileSync } from 'node:fs'
import { register } from '../backend.ts'

const DM = 'com.nuxy.download-manager'
const EXT_ID = 'com.nuxy.video-downloader'
const TMP = '/tmp/nuxy-vd-abc123'
const COOKIE = 'session=s3cr3t; token=t0k'
const AUTH = 'Bearer abc.def'
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'))

interface FakeHandle {
  onData: (h: (chunk: string) => void) => void
  onClose: (h: (code: number | null) => void) => void
  kill: ReturnType<typeof vi.fn>
  data: (chunk: string) => void
  close: (code: number | null) => void
}

function fakeHandle(): FakeHandle {
  let d: ((c: string) => void) | null = null
  let c: ((code: number | null) => void) | null = null
  return {
    onData: (h) => (d = h),
    onClose: (h) => (c = h),
    kill: vi.fn(),
    data: (chunk) => d?.(chunk),
    close: (code) => c?.(code),
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('downloadMedia / getFormats with request context', () => {
  let core: CoreContext
  let handlers: Record<string, MockIpcHandler>
  let publicChannels: Set<string>
  let spawned: Array<{ bin: string; args: string[]; handle: FakeHandle }>
  let which: Record<string, string>
  let dirNames: string[]

  beforeEach(() => {
    spawned = []
    which = { 'yt-dlp': '/usr/bin/yt-dlp', ffmpeg: '/usr/bin/ffmpeg' }
    dirNames = []
    ;({ core, handlers, publicChannels } = createMockCore({
      fs: {
        homedir: vi.fn().mockReturnValue('/home/test'),
        tmpdir: vi.fn().mockReturnValue('/tmp'),
        mkdir: vi.fn().mockResolvedValue(undefined),
        mkdtemp: vi.fn().mockResolvedValue(TMP),
        writeFile: vi.fn().mockResolvedValue(undefined),
        readDir: vi
          .fn()
          .mockImplementation(async () => dirNames.map((name) => ({ name, isDir: false }))),
        fileExists: vi.fn().mockResolvedValue(true),
        rm: vi.fn().mockResolvedValue(undefined),
        rmdir: vi.fn().mockResolvedValue(undefined),
      },
      shell: {
        exec: vi.fn().mockImplementation(async (cmd: string, args: string[]) => {
          if (cmd === 'which') {
            const p = which[args[0]]
            return p ? { stdout: p, code: 0 } : { stdout: '', code: 1 }
          }
          return { stdout: JSON.stringify({ title: 'T', formats: [] }), code: 0 }
        }),
        spawn: vi.fn().mockImplementation((bin: string, args: string[]) => {
          const handle = fakeHandle()
          spawned.push({ bin, args, handle })
          return handle
        }),
      },
      settings: {
        read: vi
          .fn()
          .mockImplementation((key: string) =>
            Promise.resolve(key === 'downloadPath' ? '~/Downloads' : '')
          ),
        write: vi.fn().mockResolvedValue(undefined),
      },
      extensions: { invoke: vi.fn().mockResolvedValue({ success: true }) },
    }))
    register(core)
  })

  const full = {
    url: 'https://cdn.example.com/v/master.m3u8?sig=signed-secret',
    fileName: 'Clip',
    referer: 'https://example.com/watch',
    origin: 'https://example.com',
    userAgent: 'Mozilla/5.0',
    headers: { Authorization: AUTH },
    cookies: COOKIE,
    cookieDomain: 'cdn.example.com',
  }

  const allArgv = () => JSON.stringify(spawned.map((s) => s.args))
  const writes = () => vi.mocked(core.fs.writeFile).mock.calls
  const removed = () => vi.mocked(core.fs.rm).mock.calls.map((c) => c[0])

  it('exposes getFormats and downloadMedia publicly with samples', () => {
    expect(publicChannels.has('downloadMedia')).toBe(true)
    expect(publicChannels.has('getFormats')).toBe(true)
    expect(manifest.ipc.public).toEqual(expect.arrayContaining(['downloadMedia', 'getFormats']))
    expect(manifest.ipc.samples.downloadMedia).toBeDefined()
    expect(manifest.ipc.samples.getFormats).toBeDefined()
  })

  it.each([
    [{ url: 'file:///etc/passwd' }],
    [{ url: '-xexec' }],
    [{ url: '--exec=id' }],
    [{ url: 'https://a/b', cookies: 'a=b' }],
  ])('rejects %o without spawning', async (payload) => {
    await expect(handlers.downloadMedia(payload)).rejects.toThrow()
    expect(spawned).toHaveLength(0)
  })

  it('passes secrets through 0600 temp files only, -- before the URL', async () => {
    const { jobId } = (await handlers.downloadMedia(full)) as { jobId: string }
    expect(typeof jobId).toBe('string')

    expect(core.fs.mkdtemp).toHaveBeenCalledWith('nuxy-vd-')
    expect(core.fs.writeFile).toHaveBeenCalledWith(
      `${TMP}/cookies.txt`,
      expect.stringContaining('cdn.example.com\tFALSE\t/\tFALSE\t0\tsession\ts3cr3t'),
      { mode: 0o600 }
    )
    expect(core.fs.writeFile).toHaveBeenCalledWith(
      `${TMP}/yt-dlp.conf`,
      expect.stringContaining(`--add-header "Authorization:${AUTH}"`),
      { mode: 0o600 }
    )

    expect(spawned).toHaveLength(1)
    const { bin, args } = spawned[0]
    expect(bin).toBe('/usr/bin/yt-dlp')
    expect(args.slice(-2)).toEqual(['--', full.url])
    expect(args).toEqual(
      expect.arrayContaining([
        '--config-locations',
        `${TMP}/yt-dlp.conf`,
        '--cookies',
        `${TMP}/cookies.txt`,
        '--downloader',
        'm3u8:native',
        '-o',
        '/home/test/Downloads/Clip.%(ext)s',
      ])
    )
    for (const secret of ['s3cr3t', 't0k', 'Bearer', 'Mozilla/5.0', 'example.com/watch']) {
      expect(allArgv()).not.toContain(secret)
    }
    expect(core.extensions.invoke).toHaveBeenCalledWith(
      DM,
      'registerExternal',
      expect.objectContaining({ extensionId: EXT_ID, jobId, fileName: 'Clip' })
    )
  })

  it('logs neither secrets nor the signed URL', async () => {
    await handlers.downloadMedia(full)
    spawned[0].handle.close(1)
    await flush()
    const logs = JSON.stringify([
      vi.mocked(core.logger.info).mock.calls,
      vi.mocked(core.logger.warn).mock.calls,
      vi.mocked(core.logger.error).mock.calls,
    ])
    expect(logs).not.toContain('s3cr3t')
    expect(logs).not.toContain('signed-secret')
    expect(logs).not.toContain('Bearer')
  })

  it.each([
    ['success', 0],
    ['failure', 1],
  ])('deletes the temp files after %s', async (_label, code) => {
    await handlers.downloadMedia(full)
    expect(removed()).toEqual([])
    spawned[0].handle.close(code)
    await flush()
    expect(removed()).toEqual(expect.arrayContaining([`${TMP}/cookies.txt`, `${TMP}/yt-dlp.conf`]))
    expect(core.fs.rmdir).toHaveBeenCalledWith(TMP)
    expect(core.extensions.invoke).toHaveBeenCalledWith(
      DM,
      'updateExternal',
      expect.objectContaining({ status: code === 0 ? 'completed' : 'failed' })
    )
  })

  it('cleans up and starts nothing when download-manager rejects the job', async () => {
    vi.mocked(core.extensions.invoke).mockRejectedValueOnce(new Error('dm down'))
    await expect(handlers.downloadMedia(full)).rejects.toThrow('dm down')
    expect(spawned).toHaveLength(0)
    expect(removed()).toEqual(expect.arrayContaining([`${TMP}/cookies.txt`, `${TMP}/yt-dlp.conf`]))
    expect(core.fs.rmdir).toHaveBeenCalledWith(TMP)
  })

  it('deletes the temp files on cancel', async () => {
    const { jobId } = (await handlers.downloadMedia(full)) as { jobId: string }
    await handlers.cancel({ jobId })
    await flush()
    expect(spawned[0].handle.kill).toHaveBeenCalled()
    expect(removed()).toEqual(expect.arrayContaining([`${TMP}/cookies.txt`, `${TMP}/yt-dlp.conf`]))
    expect(core.fs.rmdir).toHaveBeenCalledWith(TMP)
  })

  it('keeps the temp files while paused and reuses them on resume', async () => {
    const { jobId } = (await handlers.downloadMedia(full)) as { jobId: string }
    await handlers.pause({ jobId })
    spawned[0].handle.close(null)
    await flush()
    expect(removed()).toEqual([])
    await handlers.resume({ jobId })
    expect(spawned).toHaveLength(2)
    expect(spawned[1].args).toEqual(spawned[0].args)
  })

  it('without cookies writes no cookie file and passes no --cookies', async () => {
    await handlers.downloadMedia({ url: 'https://a.example/v.mp4' })
    expect(writes().map((c) => c[0])).toEqual([`${TMP}/yt-dlp.conf`])
    expect(spawned[0].args).not.toContain('--cookies')
  })

  it('separate audio: downloads both parts, merges with ffmpeg, deletes the parts', async () => {
    await handlers.downloadMedia({ ...full, audioUrl: 'https://cdn.example.com/a/en.m3u8' })
    const v = spawned[0]
    expect(v.args).toContain('/home/test/Downloads/Clip.v.%(ext)s')
    v.handle.data('[download] Destination: /home/test/Downloads/Clip.v.mp4\n')
    v.handle.data('[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05\n')
    v.handle.close(0)
    await flush()

    const a = spawned[1]
    expect(a.args).toContain('/home/test/Downloads/Clip.a.%(ext)s')
    expect(a.args.slice(-2)).toEqual(['--', 'https://cdn.example.com/a/en.m3u8'])
    a.handle.data('[download] Destination: /home/test/Downloads/Clip.a.m4a\n')
    a.handle.data('[download]  50.0% of 2.00MiB at 1.00MiB/s ETA 00:01\n')
    a.handle.close(0)
    await flush()

    // combined progress: 10 MiB done + 1 MiB of 2 MiB
    expect(core.extensions.invoke).toHaveBeenCalledWith(
      DM,
      'updateExternal',
      expect.objectContaining({ bytesDownloaded: 11 * 1024 * 1024, totalBytes: 12 * 1024 * 1024 })
    )

    const m = spawned[2]
    expect(m.bin).toBe('/usr/bin/ffmpeg')
    expect(m.args).toEqual([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      '/home/test/Downloads/Clip.v.mp4',
      '-i',
      '/home/test/Downloads/Clip.a.m4a',
      '-c',
      'copy',
      '/home/test/Downloads/Clip.mp4',
    ])
    m.handle.close(0)
    await flush()
    expect(removed()).toEqual(
      expect.arrayContaining(['/home/test/Downloads/Clip.v.mp4', '/home/test/Downloads/Clip.a.m4a'])
    )
    expect(core.extensions.invoke).toHaveBeenCalledWith(
      DM,
      'updateExternal',
      expect.objectContaining({ status: 'completed', filePath: '/home/test/Downloads/Clip.mp4' })
    )
  })

  it('separate audio needs ffmpeg', async () => {
    delete which.ffmpeg
    await expect(
      handlers.downloadMedia({
        url: 'https://a.example/v.m3u8',
        audioUrl: 'https://a.example/a.m3u8',
      })
    ).rejects.toThrow()
    expect(spawned).toHaveLength(0)
    expect(core.fs.mkdtemp).not.toHaveBeenCalled()
  })

  it('audio only: ba/b and an _audio name', async () => {
    await handlers.downloadMedia({
      url: 'https://a.example/v.m3u8',
      fileName: 'Song',
      audioOnly: true,
    })
    const { args } = spawned[0]
    expect(args[args.indexOf('-f') + 1]).toBe('ba/b')
    expect(args).toContain('/home/test/Downloads/Song_audio.%(ext)s')
    expect(args).not.toContain('--merge-output-format')
  })

  it('an /audio URL counts as audio only (legacy rule)', async () => {
    await handlers.downloadMedia({ url: 'https://a.example/audio/track.m3u8', fileName: 'Song' })
    expect(spawned[0].args).toContain('/home/test/Downloads/Song_audio.%(ext)s')
  })

  it('never overwrites: picks "name (2)" when the name is taken', async () => {
    dirNames = ['Clip.mp4']
    await handlers.downloadMedia({ url: 'https://a.example/v.m3u8', fileName: 'Clip' })
    expect(spawned[0].args).toContain('/home/test/Downloads/Clip (2).%(ext)s')
  })

  it('sanitizes the file name (no traversal)', async () => {
    await handlers.downloadMedia({ url: 'https://a.example/v.m3u8', fileName: '../../etc/x' })
    expect(spawned[0].args).toContain('/home/test/Downloads/_.._etc_x.%(ext)s')
  })

  describe('getFormats with context', () => {
    it('uses the same temp files, -- before the URL, and cleans up', async () => {
      await handlers.getFormats({
        url: full.url,
        referer: full.referer,
        headers: full.headers,
        cookies: COOKIE,
        cookieDomain: 'cdn.example.com',
      })
      const call = vi.mocked(core.shell.exec).mock.calls.find((c) => c[0] === '/usr/bin/yt-dlp')!
      const args = call[1]
      expect(args).toEqual(
        expect.arrayContaining([
          '--config-locations',
          `${TMP}/yt-dlp.conf`,
          '--cookies',
          `${TMP}/cookies.txt`,
          '-J',
        ])
      )
      expect(args.slice(-2)).toEqual(['--', full.url])
      expect(JSON.stringify(args)).not.toContain('s3cr3t')
      expect(removed()).toEqual(
        expect.arrayContaining([`${TMP}/cookies.txt`, `${TMP}/yt-dlp.conf`])
      )
      expect(core.fs.rmdir).toHaveBeenCalledWith(TMP)
    })

    it('rejects a non-http URL', async () => {
      await expect(handlers.getFormats({ url: 'file:///etc/passwd' })).rejects.toThrow()
    })
  })
})
