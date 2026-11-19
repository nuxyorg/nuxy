import fsPromises from 'fs/promises'
import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * Per-extension cache directories (`core.fs.cacheDir()`), served to the
 * renderer as `nuxy-ext://cache/<ext-id>/<file>` so extension frontends can
 * show media their backend generated (e.g. video preview clips).
 */

/** Host of the `nuxy-ext://cache/<ext-id>/<file>` route. */
export const CACHE_PROTOCOL_HOST = 'cache'

const SAFE_EXT_ID = /^[a-z0-9][a-z0-9._-]*$/i
/** Only flat file names: no directories, no leading dot. */
const SAFE_FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/** Media types the route serves; anything else is refused. */
const MEDIA_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

/** `$XDG_CACHE_HOME/nuxy/ext/<ext-id>` (default `~/.cache/nuxy/ext/<ext-id>`). */
export function extensionCacheDir(
  extId: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir()
): string {
  if (!SAFE_EXT_ID.test(extId) || extId.includes('..')) {
    throw new Error(`Invalid extension id for cache dir: ${extId}`)
  }
  const cacheHome = env.XDG_CACHE_HOME?.trim() || path.join(home, '.cache')
  return path.join(cacheHome, 'nuxy', 'ext', extId)
}

/** Absolute path of `<ext-id>/<file>` in that extension's cache, or null if refused or missing. */
export function resolveCacheFile(
  rest: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir()
): string | null {
  const [pathPart] = rest.split(/[?#]/)
  const parts = pathPart.split('/')
  if (parts.length !== 2) return null
  const [extId, name] = parts.map((p) => {
    try {
      return decodeURIComponent(p)
    } catch {
      return ''
    }
  })
  if (!SAFE_EXT_ID.test(extId) || extId.includes('..')) return null
  if (!SAFE_FILE_NAME.test(name)) return null
  if (!MEDIA_TYPES[path.extname(name).toLowerCase()]) return null
  const file = path.join(extensionCacheDir(extId, env, home), name)
  return fs.existsSync(file) ? file : null
}

/** Parses a single `bytes=` range against `size`; `'invalid'` when unsatisfiable. */
function parseRange(header: string, size: number): { start: number; end: number } | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (match[1] === '' && match[2] === '')) return 'invalid'
  let start: number
  let end: number
  if (match[1] === '') {
    // Suffix range: the last N bytes.
    start = Math.max(0, size - Number(match[2]))
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

/**
 * Serves a cache file, honouring a `Range` header (media elements need 206
 * responses to seek and loop).
 */
export async function cacheFileResponse(file: string, range: string | null): Promise<Response> {
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
  const data = await fsPromises.readFile(file)
  const size = data.length
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }

  if (!range) {
    return new Response(data, {
      status: 200,
      headers: { ...base, 'Content-Length': String(size) },
    })
  }
  const parsed = parseRange(range, size)
  if (parsed === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...base, 'Content-Range': `bytes */${size}` },
    })
  }
  const { start, end } = parsed
  return new Response(data.subarray(start, end + 1), {
    status: 206,
    headers: {
      ...base,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
    },
  })
}
