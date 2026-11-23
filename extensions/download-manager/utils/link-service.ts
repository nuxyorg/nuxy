import type { CoreContext } from '@nuxyorg/extension-sdk'
import {
  linkProbeArgs,
  mediaProbeArgs,
  parseDfAvail,
  parseLinkProbe,
  parseMediaProbe,
  thumbnailArgs,
  thumbnailSeek,
  type LinkInfo,
  type MediaInfo,
} from './link-probe.ts'

export interface MediaPreview {
  media: MediaInfo | null
  /** `nuxy-ext://cache/…` url of one frame (or the cover), or null. */
  thumbnail: string | null
}

export interface LinkService {
  /** Headers of `url` (see `link-probe.ts`); rejects when no server answers. */
  probe(url: string): Promise<LinkInfo>
  /** Media facts and a thumbnail of a video, audio file or picture; nulls for anything else. */
  media(url: string): Promise<MediaPreview>
  /** Bytes free where `dir` (absolute) is, or would be created; null when unknown. */
  freeSpace(dir: string): Promise<number | null>
}

/** Probe answers are reused this long (the form re-asks as the query changes). */
const CACHE_MS = 5 * 60 * 1000
/** Longest wait for ffprobe or ffmpeg (they also time out reads themselves). */
const MEDIA_TIMEOUT_MS = 20_000
/** A picture is fetched whole for its thumbnail only up to this size. */
const MAX_PICTURE_BYTES = 25 * 1024 * 1024
/** Thumbnails kept in the cache dir; older ones are deleted. */
const MAX_THUMBNAILS = 10

const NO_MEDIA: MediaPreview = { media: null, thumbnail: null }

function assertHttpUrl(url: unknown): string {
  try {
    const parsed = new URL(String(url))
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
  } catch {
    // Reported below.
  }
  throw new Error('Invalid URL: only http/https are supported')
}

/** FNV-1a of the url: a stable, file-name-safe thumbnail name. */
function hashOf(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

function cached<T>() {
  const map = new Map<string, { at: number; value: Promise<T> }>()
  return (key: string, make: () => Promise<T>): Promise<T> => {
    const hit = map.get(key)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
    const value = make()
    map.set(key, { at: Date.now(), value })
    // A failure is not kept: the next ask tries again.
    value.catch(() => map.delete(key))
    return value
  }
}

export function createLinkService(core: CoreContext, extensionId: string): LinkService {
  const probes = cached<LinkInfo>()
  const previews = cached<MediaPreview>()
  const thumbnails: string[] = []

  async function run(cmd: string, args: string[]): Promise<{ stdout: string; code: number }> {
    const res = await withTimeout(
      core.shell.exec(cmd, args, { maxBuffer: 4 * 1024 * 1024 }).catch(() => null),
      MEDIA_TIMEOUT_MS,
      null
    )
    return res ?? { stdout: '', code: -1 }
  }

  function probe(rawUrl: string): Promise<LinkInfo> {
    const url = assertHttpUrl(rawUrl)
    return probes(url, async () => {
      const res = await core.shell.exec('curl', linkProbeArgs(url))
      const info = parseLinkProbe(url, res.stdout)
      if (info.status === null) {
        const reason = (res.stderr ?? '').replace(/^curl: \(\d+\)\s*/m, '').trim()
        throw new Error(
          reason ? `Could not reach the server: ${reason}` : 'Could not reach the server'
        )
      }
      return info
    })
  }

  async function keepThumbnail(path: string): Promise<void> {
    const at = thumbnails.indexOf(path)
    if (at >= 0) thumbnails.splice(at, 1)
    thumbnails.push(path)
    while (thumbnails.length > MAX_THUMBNAILS) {
      const old = thumbnails.shift()
      if (old) await core.fs.rm(old).catch(() => {})
    }
  }

  async function makeThumbnail(info: LinkInfo, media: MediaInfo | null): Promise<string | null> {
    if (info.kind === 'image' && (info.size === null || info.size > MAX_PICTURE_BYTES)) return null
    const dir = await core.fs.cacheDir()
    const name = `link-${hashOf(info.url)}.jpg`
    const path = `${dir}/${name}`
    const seek = thumbnailSeek(info.kind, media?.durationSec ?? null)
    const res = await run('ffmpeg', thumbnailArgs(info.finalUrl, path, seek))
    if (res.code !== 0) {
      await core.fs.rm(path).catch(() => {})
      return null
    }
    const stat = await core.fs.stat(path).catch(() => null)
    if (!stat || stat.size === 0) return null
    await keepThumbnail(path)
    return `nuxy-ext://cache/${extensionId}/${name}?v=${Math.round(stat.mtimeMs)}`
  }

  function media(rawUrl: string): Promise<MediaPreview> {
    const url = assertHttpUrl(rawUrl)
    return previews(url, async () => {
      const info = await probe(url)
      if (info.kind !== 'video' && info.kind !== 'audio' && info.kind !== 'image') return NO_MEDIA
      const res = await run('ffprobe', mediaProbeArgs(info.finalUrl))
      if (res.code !== 0) return NO_MEDIA
      const facts = parseMediaProbe(res.stdout)
      if (!facts) return NO_MEDIA
      return { media: facts, thumbnail: await makeThumbnail(info, facts) }
    })
  }

  async function freeSpace(dir: string): Promise<number | null> {
    if (!dir.startsWith('/')) return null
    let path = dir.replace(/\/+$/, '') || '/'
    // The folder may not exist yet: measure the nearest one that does.
    while (path !== '/' && !(await core.fs.fileExists(path).catch(() => false))) {
      path = path.slice(0, path.lastIndexOf('/')) || '/'
    }
    const res = await run('df', ['-B1', '--output=avail', path])
    return res.code === 0 ? parseDfAvail(res.stdout) : null
  }

  return { probe, media, freeSpace }
}
