import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  files: new Map<string, Buffer>(),
  crops: [] as unknown[],
  resizes: [] as unknown[],
  empty: false,
  size: { width: 300, height: 200 },
}))

vi.mock('electron', () => {
  const image = {
    isEmpty: () => h.empty,
    getSize: () => h.size,
    crop: (r: unknown) => {
      h.crops.push(r)
      return image
    },
    resize: (o: unknown) => {
      h.resizes.push(o)
      return image
    },
    toDataURL: () => 'data:image/png;base64,QQ==',
  }
  return { nativeImage: { createFromBuffer: vi.fn(() => image) } }
})

vi.mock('fs/promises', () => ({
  default: {
    stat: vi.fn(async (p: string) => {
      const b = h.files.get(p)
      if (!b) throw new Error('ENOENT')
      return { size: b.length, isFile: () => true }
    }),
    readFile: vi.fn(async (p: string) => h.files.get(p)!),
  },
}))

vi.mock('@nuxyorg/core', () => ({
  kernelLogger: { child: () => ({ silly: vi.fn(), warn: vi.fn(), info: vi.fn() }) },
}))

const { loadArtwork, resetArtworkCacheForTests } = await import('./artwork.js')
const { nativeImage } = await import('electron')

beforeEach(() => {
  h.files.clear()
  h.crops.length = 0
  h.resizes.length = 0
  h.empty = false
  h.size = { width: 300, height: 200 }
  resetArtworkCacheForTests()
  vi.mocked(nativeImage.createFromBuffer).mockClear()
})

afterEach(() => vi.unstubAllGlobals())

describe('loadArtwork', () => {
  it('reads a file:// cover, crops it square and shrinks it to 96 px', async () => {
    h.files.set('/tmp/cover.jpg', Buffer.from('img'))
    await expect(loadArtwork('file:///tmp/cover.jpg')).resolves.toBe('data:image/png;base64,QQ==')
    expect(h.crops).toEqual([{ x: 50, y: 0, width: 200, height: 200 }])
    expect(h.resizes).toEqual([{ width: 96, height: 96, quality: 'good' }])
  })

  it('fetches an https cover', async () => {
    const fetchMock = vi.fn(async () => new Response(Buffer.from('img'), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadArtwork('https://i.scdn.co/image/abc')).resolves.toMatch(/^data:image\/png/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('caches by url', async () => {
    h.files.set('/tmp/a.png', Buffer.from('img'))
    await loadArtwork('file:///tmp/a.png')
    await loadArtwork('file:///tmp/a.png')
    expect(nativeImage.createFromBuffer).toHaveBeenCalledTimes(1)
  })

  it('is null for other schemes, missing files, failed fetches and non-images', async () => {
    await expect(loadArtwork('ftp://x/y.png')).resolves.toBeNull()
    await expect(loadArtwork('file:///missing.png')).resolves.toBeNull()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 }))
    )
    await expect(loadArtwork('https://x/404.png')).resolves.toBeNull()
    h.files.set('/tmp/not-image', Buffer.from('text'))
    h.empty = true
    await expect(loadArtwork('file:///tmp/not-image')).resolves.toBeNull()
  })

  it('refuses files larger than 8 MB', async () => {
    h.files.set('/tmp/huge.png', Buffer.alloc(9 * 1024 * 1024))
    await expect(loadArtwork('file:///tmp/huge.png')).resolves.toBeNull()
    expect(nativeImage.createFromBuffer).not.toHaveBeenCalled()
  })
})
