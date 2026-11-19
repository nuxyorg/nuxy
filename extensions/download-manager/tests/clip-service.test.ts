import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { CoreContext } from '@nuxyorg/extension-sdk'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createClipService, type ClipService } from '../utils/clip-service.ts'
import type { DownloadItem } from '../types.ts'

const CACHE = '/cache/nuxy/ext/com.nuxy.download-manager'
const EXT = 'com.nuxy.download-manager'

function item(overrides: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id: 'd1',
    url: 'https://example.com/movie.mkv',
    fileName: 'movie.mkv',
    filePath: '/home/u/Downloads/movie.mkv',
    status: 'completed',
    bytesDownloaded: 100,
    totalBytes: 100,
    speedBps: 0,
    error: null,
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:05:00.000Z',
    thumbnail: null,
    ...overrides,
  }
}

type Exec = ReturnType<typeof vi.fn>

describe('clip service', () => {
  let core: CoreContext
  let exec: Exec
  let stat: ReturnType<typeof vi.fn>
  let service: ClipService
  /** Files that "exist", path → mtimeMs. */
  let files: Map<string, number>

  beforeEach(() => {
    files = new Map([['/home/u/Downloads/movie.mkv', 1000]])
    exec = vi.fn(async (cmd: string, args: string[]) => {
      if (cmd === 'which') return { stdout: `/usr/bin/${args[0]}\n`, code: 0 }
      if (cmd === '/usr/bin/ffprobe') return { stdout: '600.0\n', code: 0 }
      if (cmd === '/usr/bin/ffmpeg') {
        files.set(args[args.length - 1], 2000)
        return { stdout: '', code: 0 }
      }
      return { stdout: '', code: 1 }
    })
    stat = vi.fn(async (p: string) => {
      const mtimeMs = files.get(p)
      if (mtimeMs === undefined) throw new Error('ENOENT')
      return { isDir: false, size: 1, mtimeMs }
    })
    ;({ core } = createMockCore({
      fs: {
        cacheDir: vi.fn().mockResolvedValue(CACHE),
        stat,
        rename: vi.fn(async (src: string, dest: string) => {
          files.set(dest, files.get(src) ?? 0)
          files.delete(src)
        }),
        rm: vi.fn(async (p: string) => {
          files.delete(p)
        }),
      },
      shell: { exec, spawn: vi.fn(), open: vi.fn() },
    }))
    service = createClipService(core, EXT)
  })

  it('cuts a clip from a finished video and returns its cache url', async () => {
    const url = await service.get(item())
    expect(url).toBe(`nuxy-ext://cache/${EXT}/d1.mp4?v=2000`)
    const ffmpegCall = exec.mock.calls.find(([cmd]) => cmd === '/usr/bin/ffmpeg')!
    const args = ffmpegCall[1] as string[]
    expect(args).toContain('/home/u/Downloads/movie.mkv')
    // Written to a temporary name, then moved into place.
    expect(args[args.length - 1]).toBe(`${CACHE}/d1.part.mp4`)
    expect(files.has(`${CACHE}/d1.mp4`)).toBe(true)
  })

  it('reuses a clip that is newer than the video', async () => {
    files.set(`${CACHE}/d1.mp4`, 5000)
    expect(await service.get(item())).toBe(`nuxy-ext://cache/${EXT}/d1.mp4?v=5000`)
    expect(exec.mock.calls.some(([cmd]) => cmd === '/usr/bin/ffmpeg')).toBe(false)
  })

  it('re-cuts a clip older than the video', async () => {
    files.set(`${CACHE}/d1.mp4`, 500)
    await service.get(item())
    expect(exec.mock.calls.some(([cmd]) => cmd === '/usr/bin/ffmpeg')).toBe(true)
  })

  it('cuts only once for concurrent requests', async () => {
    const [a, b] = await Promise.all([service.get(item()), service.get(item())])
    expect(a).toBe(b)
    expect(exec.mock.calls.filter(([cmd]) => cmd === '/usr/bin/ffmpeg')).toHaveLength(1)
  })

  it('has no clip for unfinished downloads or non-video files', async () => {
    expect(await service.get(item({ status: 'downloading' }))).toBeNull()
    expect(await service.get(item({ fileName: 'a.iso', filePath: '/d/a.iso' }))).toBeNull()
    expect(exec).not.toHaveBeenCalled()
  })

  it('cuts a clip for a video whose name has no extension but whose path does', async () => {
    files.set('/home/u/Downloads/My Video.webm', 1000)
    const url = await service.get(
      item({ fileName: 'My Video', filePath: '/home/u/Downloads/My Video.webm' })
    )
    expect(url).toBe(`nuxy-ext://cache/${EXT}/d1.mp4?v=2000`)
  })

  it('has no clip when the video file is gone', async () => {
    files.clear()
    expect(await service.get(item())).toBeNull()
  })

  it('has no clip, and stops trying, when ffmpeg is not installed', async () => {
    exec.mockImplementation(async () => ({ stdout: '', code: 1 }))
    expect(await service.get(item())).toBeNull()
    expect(await service.get(item({ id: 'd2' }))).toBeNull()
    expect(exec.mock.calls.filter(([cmd]) => cmd === 'which').length).toBeLessThanOrEqual(2)
  })

  it('has no clip when ffmpeg fails, and removes its partial output', async () => {
    exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'which') return { stdout: `/usr/bin/${args[0]}\n`, code: 0 }
      if (cmd === '/usr/bin/ffprobe') return { stdout: '600\n', code: 0 }
      files.set(args[args.length - 1], 1)
      return { stdout: '', stderr: 'boom', code: 1 }
    })
    expect(await service.get(item())).toBeNull()
    expect(files.has(`${CACHE}/d1.part.mp4`)).toBe(false)
  })

  it('does not retry a video that failed until it changes', async () => {
    exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'which') return { stdout: `/usr/bin/${args[0]}\n`, code: 0 }
      if (cmd === '/usr/bin/ffprobe') return { stdout: 'N/A\n', code: 0 }
      return { stdout: '', code: 1 }
    })
    await service.get(item())
    await service.get(item())
    expect(exec.mock.calls.filter(([cmd]) => cmd === '/usr/bin/ffprobe')).toHaveLength(1)
  })

  it('deletes the clip of a removed download', async () => {
    files.set(`${CACHE}/d1.mp4`, 5000)
    await service.remove('d1')
    expect(files.has(`${CACHE}/d1.mp4`)).toBe(false)
  })

  it('ignores removing a download without a clip', async () => {
    await expect(service.remove('nope')).resolves.toBeUndefined()
  })
})
