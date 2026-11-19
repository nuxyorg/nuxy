import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { DownloadItem } from '../types.ts'
import {
  clipFfmpegArgs,
  clipFileName,
  clipSegments,
  isVideoItem,
  parseProbeDuration,
  probeDurationArgs,
} from './preview-clip.ts'

export interface ClipService {
  /** `nuxy-ext://cache/…` url of the download's preview clip, cutting it on first use; null when there is none. */
  get(item: DownloadItem): Promise<string | null>
  /** Deletes the clip of a removed download. */
  remove(downloadId: string): Promise<void>
}

interface Tools {
  ffmpeg: string
  ffprobe: string
}

/**
 * Cuts and caches preview clips (see `preview-clip.ts`) in the extension's
 * cache dir. Clips are cut lazily, when a finished video is first selected,
 * and re-cut when the video file is newer than its clip.
 */
export function createClipService(core: CoreContext, extensionId: string): ClipService {
  let tools: Promise<Tools | null> | null = null
  const inFlight = new Map<string, Promise<string | null>>()
  /** Videos that could not be clipped, by `<id>:<mtime>`; retried once the file changes. */
  const failed = new Set<string>()

  async function which(bin: string): Promise<string | null> {
    try {
      const { stdout, code } = await core.shell.exec('which', [bin])
      const path = stdout.trim()
      return code === 0 && path ? path : null
    } catch {
      return null
    }
  }

  function findTools(): Promise<Tools | null> {
    tools ??= (async () => {
      const [ffmpeg, ffprobe] = await Promise.all([which('ffmpeg'), which('ffprobe')])
      return ffmpeg && ffprobe ? { ffmpeg, ffprobe } : null
    })()
    return tools
  }

  async function mtimeOf(path: string): Promise<number | null> {
    try {
      return (await core.fs.stat(path)).mtimeMs
    } catch {
      return null
    }
  }

  const urlFor = (name: string, mtimeMs: number): string =>
    `nuxy-ext://cache/${extensionId}/${name}?v=${Math.round(mtimeMs)}`

  async function cut(item: DownloadItem): Promise<string | null> {
    const sourceMtime = await mtimeOf(item.filePath)
    if (sourceMtime === null) return null
    const failKey = `${item.id}:${sourceMtime}`
    if (failed.has(failKey)) return null

    const dir = await core.fs.cacheDir()
    const name = clipFileName(item.id)
    const clipPath = `${dir}/${name}`
    const clipMtime = await mtimeOf(clipPath)
    if (clipMtime !== null && clipMtime >= sourceMtime) return urlFor(name, clipMtime)

    const bins = await findTools()
    if (!bins) return null

    const probe = await core.shell
      .exec(bins.ffprobe, probeDurationArgs(item.filePath))
      .catch(() => null)
    const segments = probe?.code === 0 ? clipSegments(parseProbeDuration(probe.stdout)) : []
    if (segments.length === 0) {
      failed.add(failKey)
      return null
    }

    const partPath = clipPath.replace(/\.mp4$/, '.part.mp4')
    const result = await core.shell
      .exec(bins.ffmpeg, clipFfmpegArgs(item.filePath, partPath, segments))
      .catch(() => null)
    if (result?.code !== 0) {
      failed.add(failKey)
      await core.fs.rm(partPath).catch(() => {})
      return null
    }
    await core.fs.rename(partPath, clipPath)
    const doneMtime = await mtimeOf(clipPath)
    return doneMtime === null ? null : urlFor(name, doneMtime)
  }

  return {
    get(item) {
      if (item.status !== 'completed' || !item.filePath || !isVideoItem(item)) {
        return Promise.resolve(null)
      }
      const running = inFlight.get(item.id)
      if (running) return running
      const job = cut(item)
        .catch(() => null)
        .finally(() => inFlight.delete(item.id))
      inFlight.set(item.id, job)
      return job
    },

    async remove(downloadId) {
      try {
        const dir = await core.fs.cacheDir()
        await core.fs.rm(`${dir}/${clipFileName(downloadId)}`)
      } catch {
        // No clip was cut for it.
      }
    },
  }
}
