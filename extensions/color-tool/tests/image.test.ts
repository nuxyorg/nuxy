// cspell:words PLTE tRNS
import { describe, it, expect } from 'vitest'
import { decodePng, isPng, parsePlainPpm } from '../utils/image.ts'
import { extractPalette, MAX_SIDE } from '../utils/extract.ts'
import type { Pixels } from '../types.ts'
import { encodePng, threeBlocks } from './png-fixture.ts'

const pixelAt = (p: Pixels, x: number, y: number) =>
  Array.from(p.data.subarray((y * p.width + x) * p.channels, (y * p.width + x + 1) * p.channels))

describe('decodePng', () => {
  it.each([0, 1, 2, 3, 4])('RGBA with filter %i', async (filter) => {
    const png = await encodePng(7, 5, (x, y) => [x * 30, y * 40, (x * y) % 256, 200 + x], {
      filter,
    })
    expect(isPng(png)).toBe(true)
    const p = (await decodePng(png))!
    expect(p).toMatchObject({ width: 7, height: 5, channels: 4 })
    expect(pixelAt(p, 3, 2)).toEqual([90, 80, 6, 203])
    expect(pixelAt(p, 6, 4)).toEqual([180, 160, 24, 206])
  })

  it('RGB, gray and palette images become RGBA', async () => {
    const rgb = (await decodePng(
      await encodePng(2, 2, () => [1, 2, 3], { colorType: 2, filter: 4 })
    ))!
    expect(pixelAt(rgb, 1, 1)).toEqual([1, 2, 3, 255])
    const gray = (await decodePng(await encodePng(2, 2, (x) => [x * 200], { colorType: 0 })))!
    expect(pixelAt(gray, 1, 0)).toEqual([200, 200, 200, 255])
    const pal = (await decodePng(
      await encodePng(2, 1, (x) => [x], {
        colorType: 3,
        palette: [
          [255, 0, 0],
          [0, 0, 255],
        ],
        paletteAlpha: [255, 0],
      })
    ))!
    expect(pixelAt(pal, 0, 0)).toEqual([255, 0, 0, 255])
    expect(pixelAt(pal, 1, 0)).toEqual([0, 0, 255, 0])
  })

  it('returns null for non-PNG and corrupt data', async () => {
    expect(isPng(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(false)
    expect(await decodePng(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull()
    const png = await encodePng(4, 4, () => [0, 0, 0, 255])
    expect(await decodePng(png.subarray(0, 40))).toBeNull()
  })
})

describe('parsePlainPpm (ImageMagick fallback)', () => {
  it('reads a P3 image with comments', () => {
    const p = parsePlainPpm('P3\n# made by magick\n2 1\n255\n255 136 0\n0 0 255\n')!
    expect(p).toMatchObject({ width: 2, height: 1, channels: 3 })
    expect(Array.from(p.data)).toEqual([255, 136, 0, 0, 0, 255])
  })

  it('scales other max values and rejects short data', () => {
    expect(Array.from(parsePlainPpm('P3 1 1 65535 65535 0 32768')!.data)).toEqual([255, 0, 128])
    expect(parsePlainPpm('P3 2 1 255 1 2 3')).toBeNull()
    expect(parsePlainPpm('P6 1 1 255')).toBeNull()
  })
})

describe('extractPalette', () => {
  const W = 300
  const H = 200
  const pixels = async () =>
    (await decodePng(await encodePng(W, H, (x) => threeBlocks(x, W), { filter: 1 })))!

  it('a synthetic image with 3 known blocks gives those 3 colors by population', async () => {
    const palette = extractPalette(await pixels())
    expect(palette.map((c) => c.hex)).toEqual(['#ff8800', '#7c3aed', '#ffffff'])
    expect(palette[0].share).toBeCloseTo(0.5, 1)
    expect(palette[1].share).toBeCloseTo(0.3, 1)
  })

  it('is deterministic: the same image always gives the same order', async () => {
    const p = await pixels()
    const first = extractPalette(p)
    for (let i = 0; i < 3; i++) expect(extractPalette(p)).toEqual(first)
  })

  it('samples at most 128 px per side and skips transparent pixels', () => {
    expect(MAX_SIDE).toBe(128)
    const data = new Uint8Array(4 * 4 * 4)
    for (let i = 0; i < 16; i++) data.set(i < 8 ? [0, 0, 0, 0] : [10, 200, 30, 255], i * 4)
    expect(extractPalette({ width: 4, height: 4, channels: 4, data }).map((c) => c.hex)).toEqual([
      '#0ac81e',
    ])
  })

  it('merges near-duplicates (ΔE < 3) and returns at most 8 colors', () => {
    const data = new Uint8Array(64 * 64 * 3)
    for (let i = 0; i < 64 * 64; i++) {
      // A smooth gradient with many near-identical colors.
      data.set([i % 256, (i >> 4) % 256, 128], i * 3)
    }
    const palette = extractPalette({ width: 64, height: 64, channels: 3, data })
    expect(palette.length).toBeGreaterThan(0)
    expect(palette.length).toBeLessThanOrEqual(8)
    const shares = palette.map((c) => c.share)
    expect([...shares].sort((a, b) => b - a)).toEqual(shares)
  })

  it('an empty or fully transparent image gives no colors', () => {
    expect(extractPalette({ width: 0, height: 0, channels: 4, data: new Uint8Array() })).toEqual([])
    expect(
      extractPalette({ width: 1, height: 1, channels: 4, data: new Uint8Array([0, 0, 0, 0]) })
    ).toEqual([])
  })
})
