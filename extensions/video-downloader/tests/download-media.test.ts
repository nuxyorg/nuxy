// cspell:words xexec muxing matroska Türkçe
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
        rename: vi.fn().mockResolvedValue(undefined),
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

  it('hands the thumbnail to Download Manager', async () => {
    await handlers.downloadMedia({ ...full, thumbnail: 'data:image/jpeg;base64,/9j/AA==' })
    expect(core.extensions.invoke).toHaveBeenCalledWith(
      DM,
      'registerExternal',
      expect.objectContaining({ thumbnail: 'data:image/jpeg;base64,/9j/AA==' })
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

  describe('linked parts in Download Manager', () => {
    const MiB = 1024 * 1024
    const dm = (channel: string) =>
      vi
        .mocked(core.extensions.invoke)
        .mock.calls.filter((c) => c[0] === DM && c[1] === channel)
        .map((c) => c[2] as Record<string, unknown>)
    const lastOutputUpdate = (jobId: string) =>
      dm('updateExternal')
        .filter((u) => u.jobId === jobId)
        .at(-1)

    it('a single file registers no parts', async () => {
      await handlers.downloadMedia({ url: 'https://a.example/v.mp4', fileName: 'Clip' })
      spawned[0].handle.data('[download] Destination: /home/test/Downloads/Clip.mp4\n')
      spawned[0].handle.close(0)
      await flush()
      expect(dm('registerExternal')).toHaveLength(1)
      expect(dm('registerExternal')[0]).toMatchObject({ role: 'output', fileName: 'Clip' })
      expect(dm('removeExternal')).toEqual([])
    })

    it('several files: one output plus a part each, progress per part, parts removed once merged', async () => {
      const { jobId } = (await handlers.downloadMedia({
        url: 'https://a.example/v.m3u8',
        fileName: 'Clip',
        formatId: '137+140+251',
        subtitleLangs: ['tr'],
        partLabels: { '140': 'Turkish', tr: 'Türkçe' },
      })) as { jobId: string }
      expect(dm('registerExternal')[0]).toMatchObject({
        jobId,
        groupId: jobId,
        role: 'output',
        fileName: 'Clip.mkv',
      })
      const h = spawned[0].handle
      h.data('[info] Writing video subtitles to: /home/test/Downloads/Clip.tr.vtt\n')
      h.data('[download] Destination: /home/test/Downloads/Clip.f137.mp4\n')
      h.data('[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05\n')
      h.data('[download] 100.0% of 10.00MiB at 1.00MiB/s ETA 00:00\n')
      h.data('[download] Destination: /home/test/Downloads/Clip.f140.m4a\n')
      h.data('[download]  50.0% of 2.00MiB at 1.00MiB/s ETA 00:01\n')
      await flush()

      const parts = dm('registerExternal').slice(1)
      expect(parts).toEqual([
        expect.objectContaining({
          jobId: `${jobId}:p1`,
          groupId: jobId,
          role: 'part',
          label: 'parts.subtitle · Türkçe',
          filePath: '/home/test/Downloads/Clip.tr.vtt',
        }),
        expect.objectContaining({ jobId: `${jobId}:p2`, label: 'parts.video · 137' }),
        expect.objectContaining({ jobId: `${jobId}:p3`, label: 'parts.audio · Turkish' }),
      ])
      // The video part finished when the audio one started.
      expect(dm('updateExternal')).toContainEqual(
        expect.objectContaining({ jobId: `${jobId}:p2`, status: 'completed' })
      )
      expect(lastOutputUpdate(`${jobId}:p3`)).toMatchObject({
        bytesDownloaded: 1 * MiB,
        totalBytes: 2 * MiB,
      })
      // The output adds the parts up instead of restarting at 0 for each.
      expect(lastOutputUpdate(jobId)).toMatchObject({
        bytesDownloaded: 11 * MiB,
        totalBytes: 12 * MiB,
      })

      h.data('[Merger] Merging formats into "/home/test/Downloads/Clip.mkv"\n')
      await flush()
      expect(lastOutputUpdate(jobId)).toMatchObject({ phase: 'merging' })
      h.close(0)
      await flush()
      expect(dm('removeExternal').map((r) => r.jobId)).toEqual([
        `${jobId}:p1`,
        `${jobId}:p2`,
        `${jobId}:p3`,
      ])
      expect(lastOutputUpdate(jobId)).toMatchObject({
        status: 'completed',
        phase: null,
        filePath: '/home/test/Downloads/Clip.mkv',
      })
    })

    it('a failed job removes its parts too', async () => {
      const { jobId } = (await handlers.downloadMedia({
        url: 'https://a.example/v.m3u8',
        formatId: '1+2',
      })) as { jobId: string }
      const h = spawned[0].handle
      h.data('[download] Destination: /home/test/Downloads/v.f1.mp4\n')
      h.data('[download] Destination: /home/test/Downloads/v.f2.m4a\n')
      h.close(1)
      await flush()
      expect(dm('removeExternal').map((r) => r.jobId)).toEqual([`${jobId}:p1`, `${jobId}:p2`])
      expect(lastOutputUpdate(jobId)).toMatchObject({ status: 'failed' })
    })

    it('cancel removes the parts', async () => {
      const { jobId } = (await handlers.downloadMedia({
        url: 'https://a.example/v.m3u8',
        formatId: '1+2',
      })) as { jobId: string }
      const h = spawned[0].handle
      h.data('[download] Destination: /home/test/Downloads/v.f1.mp4\n')
      h.data('[download] Destination: /home/test/Downloads/v.f2.m4a\n')
      await flush()
      await handlers.cancel({ jobId })
      await flush()
      expect(dm('removeExternal').map((r) => r.jobId)).toEqual([`${jobId}:p1`, `${jobId}:p2`])
    })

    it('page subtitles: downloaded after the video, muxed in with ffmpeg; a failed one is skipped', async () => {
      const { jobId } = (await handlers.downloadMedia({
        url: 'https://a.example/v.mp4',
        fileName: 'Clip',
        subtitleUrls: [
          { url: 'https://a.example/tr.srt', lang: 'tr', name: 'Türkçe' },
          { url: 'https://a.example/broken.vtt' },
          { url: 'https://a.example/en.vtt', lang: 'en' },
        ],
      })) as { jobId: string }
      spawned[0].handle.data('[download] Destination: /home/test/Downloads/Clip.mkv\n')
      spawned[0].handle.close(0)
      await flush()
      spawned[1].handle.data('[download] Destination: /home/test/Downloads/Clip.s0.srt\n')
      spawned[1].handle.close(0)
      await flush()
      spawned[2].handle.close(1) // broken
      await flush()
      spawned[3].handle.data('[download] Destination: /home/test/Downloads/Clip.s2.vtt\n')
      spawned[3].handle.close(0)
      await flush()

      const mux = spawned[4]
      expect(mux.bin).toBe('/usr/bin/ffmpeg')
      expect(mux.args).toEqual([
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        '/home/test/Downloads/Clip.mkv',
        '-i',
        '/home/test/Downloads/Clip.s0.srt',
        '-i',
        '/home/test/Downloads/Clip.s2.vtt',
        '-map',
        '0:v',
        '-map',
        '0:a?',
        '-map',
        '1:0',
        '-map',
        '2:0',
        '-map',
        '0:s?',
        '-c',
        'copy',
        '-metadata:s:s:0',
        'language=tr',
        '-metadata:s:s:0',
        'title=Türkçe',
        '-metadata:s:s:1',
        'language=en',
        '-f',
        'matroska',
        '/home/test/Downloads/Clip.mkv.muxing',
      ])
      expect(lastOutputUpdate(jobId)).toMatchObject({ phase: 'merging' })
      mux.handle.close(0)
      await flush()
      expect(core.fs.rename).toHaveBeenCalledWith(
        '/home/test/Downloads/Clip.mkv.muxing',
        '/home/test/Downloads/Clip.mkv'
      )
      expect(removed()).toEqual(
        expect.arrayContaining([
          '/home/test/Downloads/Clip.s0.srt',
          '/home/test/Downloads/Clip.s2.vtt',
        ])
      )
      expect(
        dm('registerExternal')
          .slice(1)
          .map((p) => p.label)
      ).toEqual(['parts.video', 'parts.subtitle · Türkçe', 'parts.subtitle · en'])
      expect(lastOutputUpdate(jobId)).toMatchObject({
        status: 'completed',
        filePath: '/home/test/Downloads/Clip.mkv',
      })
    })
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
          '-O',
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
