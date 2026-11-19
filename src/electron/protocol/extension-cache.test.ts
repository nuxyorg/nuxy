import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  extensionCacheDir,
  resolveCacheFile,
  cacheFileResponse,
  CACHE_PROTOCOL_HOST,
} from './extension-cache.js'

describe('extensionCacheDir', () => {
  it('lives under $XDG_CACHE_HOME/nuxy/ext/<id>', () => {
    expect(extensionCacheDir('com.nuxy.dm', { XDG_CACHE_HOME: '/c' }, '/home/u')).toBe(
      '/c/nuxy/ext/com.nuxy.dm'
    )
  })

  it('falls back to ~/.cache', () => {
    expect(extensionCacheDir('com.nuxy.dm', {}, '/home/u')).toBe(
      '/home/u/.cache/nuxy/ext/com.nuxy.dm'
    )
  })

  it('rejects ids that could leave the cache root', () => {
    expect(() => extensionCacheDir('../evil', {}, '/home/u')).toThrow()
    expect(() => extensionCacheDir('a/b', {}, '/home/u')).toThrow()
    expect(() => extensionCacheDir('..', {}, '/home/u')).toThrow()
  })
})

describe('resolveCacheFile', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxy-ext-cache-'))
    fs.mkdirSync(path.join(root, 'nuxy', 'ext', 'com.nuxy.dm'), { recursive: true })
    fs.writeFileSync(path.join(root, 'nuxy', 'ext', 'com.nuxy.dm', 'clip.mp4'), 'x')
    fs.writeFileSync(path.join(root, 'nuxy', 'ext', 'com.nuxy.dm', 'notes.txt'), 'x')
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const env = (): NodeJS.ProcessEnv => ({ XDG_CACHE_HOME: root })

  it('serves the host name used by the protocol', () => {
    expect(CACHE_PROTOCOL_HOST).toBe('cache')
  })

  it('finds a media file in the extension cache', () => {
    expect(resolveCacheFile('com.nuxy.dm/clip.mp4', env())).toBe(
      path.join(root, 'nuxy', 'ext', 'com.nuxy.dm', 'clip.mp4')
    )
  })

  it('refuses file types that are not media', () => {
    expect(resolveCacheFile('com.nuxy.dm/notes.txt', env())).toBeNull()
  })

  it('refuses traversal and nested paths', () => {
    expect(resolveCacheFile('com.nuxy.dm/../com.nuxy.dm/clip.mp4', env())).toBeNull()
    expect(resolveCacheFile('../../etc/clip.mp4', env())).toBeNull()
    expect(resolveCacheFile('com.nuxy.dm/sub/clip.mp4', env())).toBeNull()
  })

  it('returns null for a missing file', () => {
    expect(resolveCacheFile('com.nuxy.dm/none.mp4', env())).toBeNull()
  })

  it('ignores a query string', () => {
    expect(resolveCacheFile('com.nuxy.dm/clip.mp4?v=123', env())).toBe(
      path.join(root, 'nuxy', 'ext', 'com.nuxy.dm', 'clip.mp4')
    )
  })
})

describe('cacheFileResponse', () => {
  let file: string

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxy-ext-cache-resp-'))
    file = path.join(dir, 'clip.mp4')
    fs.writeFileSync(file, Buffer.from('0123456789'))
  })

  afterEach(() => {
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
  })

  it('returns the whole file with its media type and range support', async () => {
    const res = await cacheFileResponse(file, null)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('video/mp4')
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect(res.headers.get('Content-Length')).toBe('10')
    expect(await res.text()).toBe('0123456789')
  })

  it('answers a byte range with 206', async () => {
    const res = await cacheFileResponse(file, 'bytes=2-5')
    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 2-5/10')
    expect(res.headers.get('Content-Length')).toBe('4')
    expect(await res.text()).toBe('2345')
  })

  it('answers an open-ended range', async () => {
    const res = await cacheFileResponse(file, 'bytes=7-')
    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 7-9/10')
    expect(await res.text()).toBe('789')
  })

  it('answers a suffix range', async () => {
    const res = await cacheFileResponse(file, 'bytes=-3')
    expect(await res.text()).toBe('789')
  })

  it('clamps an end past the file size', async () => {
    const res = await cacheFileResponse(file, 'bytes=8-100')
    expect(res.headers.get('Content-Range')).toBe('bytes 8-9/10')
  })

  it('rejects an unsatisfiable range with 416', async () => {
    const res = await cacheFileResponse(file, 'bytes=20-30')
    expect(res.status).toBe(416)
    expect(res.headers.get('Content-Range')).toBe('bytes */10')
  })
})
