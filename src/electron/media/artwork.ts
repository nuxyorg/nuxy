import fs from 'fs/promises'
import { fileURLToPath } from 'url'
import { nativeImage } from 'electron'
import { kernelLogger } from '@nuxyorg/core'

const log = kernelLogger.child('Media:artwork')

/** Covers larger than this are not read. */
const MAX_BYTES = 8 * 1024 * 1024
/** Output edge (px): small enough to send with every island update. */
const SIZE = 96
const FETCH_TIMEOUT_MS = 5000
const CACHE_MAX = 16

/** url → data URL (null = not loadable); insertion order = LRU. */
const cache = new Map<string, string | null>()

async function readBytes(url: string): Promise<Buffer | null> {
  if (url.startsWith('file://')) {
    const path = fileURLToPath(url)
    const st = await fs.stat(path)
    if (!st.isFile() || st.size > MAX_BYTES) return null
    return fs.readFile(path)
  }
  if (url.startsWith('https://') || url.startsWith('http://')) {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) return null
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length > MAX_BYTES ? null : buf
  }
  return null
}

/**
 * Loads a player's cover (`mpris:artUrl`: `file://` or `http(s)://`), crops it
 * square and shrinks it to a 96 px PNG data URL. Anything that does not decode
 * as an image gives null.
 */
export async function loadArtwork(url: string): Promise<string | null> {
  if (cache.has(url)) {
    const hit = cache.get(url)!
    cache.delete(url)
    cache.set(url, hit)
    return hit
  }
  let result: string | null = null
  try {
    const bytes = await readBytes(url)
    if (bytes) {
      const img = nativeImage.createFromBuffer(bytes)
      if (!img.isEmpty()) {
        const { width, height } = img.getSize()
        const side = Math.min(width, height)
        result = img
          .crop({
            x: Math.floor((width - side) / 2),
            y: Math.floor((height - side) / 2),
            width: side,
            height: side,
          })
          .resize({ width: SIZE, height: SIZE, quality: 'good' })
          .toDataURL()
      }
    }
  } catch (err) {
    log.silly('Artwork not loadable', { error: err instanceof Error ? err.message : String(err) })
  }
  cache.set(url, result)
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  return result
}

export function resetArtworkCacheForTests(): void {
  cache.clear()
}
