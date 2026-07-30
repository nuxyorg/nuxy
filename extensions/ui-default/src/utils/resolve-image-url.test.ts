// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { probeImageUrl, resolveImageUrl } from './resolve-image-url.ts'

function mockImage(loads: boolean): void {
  vi.spyOn(globalThis, 'Image').mockImplementation(function (this: HTMLImageElement) {
    const img = document.createElement('img')
    queueMicrotask(() => {
      if (loads) img.onload?.(new Event('load'))
      else img.onerror?.(new Event('error'))
    })
    return img
  })
}

describe('probeImageUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resolves true when the image loads', async () => {
    mockImage(true)
    await expect(probeImageUrl('https://example.com/ok.jpg')).resolves.toBe(true)
  })

  it('resolves false when the image fails', async () => {
    mockImage(false)
    await expect(probeImageUrl('https://example.com/missing.jpg')).resolves.toBe(false)
  })

  it('resolves false for an empty url', async () => {
    await expect(probeImageUrl('')).resolves.toBe(false)
  })
})

describe('resolveImageUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns primary when it loads', async () => {
    let call = 0
    vi.spyOn(globalThis, 'Image').mockImplementation(function (this: HTMLImageElement) {
      const img = document.createElement('img')
      const ok = call++ === 0
      queueMicrotask(() => {
        if (ok) img.onload?.(new Event('load'))
        else img.onerror?.(new Event('error'))
      })
      return img
    })

    await expect(
      resolveImageUrl('https://example.com/primary.jpg', 'https://example.com/fallback.jpg')
    ).resolves.toBe('https://example.com/primary.jpg')
  })

  it('falls back when primary fails', async () => {
    let call = 0
    vi.spyOn(globalThis, 'Image').mockImplementation(function (this: HTMLImageElement) {
      const img = document.createElement('img')
      const ok = call++ === 1
      queueMicrotask(() => {
        if (ok) img.onload?.(new Event('load'))
        else img.onerror?.(new Event('error'))
      })
      return img
    })

    await expect(
      resolveImageUrl('https://example.com/primary.jpg', 'https://example.com/fallback.jpg')
    ).resolves.toBe('https://example.com/fallback.jpg')
  })

  it('returns null when all urls fail', async () => {
    mockImage(false)
    await expect(
      resolveImageUrl('https://example.com/primary.jpg', 'https://example.com/fallback.jpg')
    ).resolves.toBe(null)
  })
})
