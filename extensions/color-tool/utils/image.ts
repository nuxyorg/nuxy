// cspell:words IHDR IDAT IEND PLTE tRNS Paeth
import type { Pixels } from '../types.ts'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** Larger images are not decoded (memory), ≈ an 8K screenshot. */
const MAX_PIXELS = 40_000_000

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIGNATURE.every((b, i) => bytes[i] === b)
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/**
 * A minimal PNG decoder (8-bit, non-interlaced; gray, RGB, palette, gray + alpha, RGBA),
 * enough for pasted screenshots. Returns RGBA, or null for anything else.
 */
export async function decodePng(bytes: Uint8Array): Promise<Pixels | null> {
  try {
    if (!isPng(bytes)) return null
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let pos = 8
    let width = 0
    let height = 0
    let colorType = -1
    let palette: Uint8Array | null = null
    let paletteAlpha: Uint8Array | null = null
    const idat: Uint8Array[] = []
    let ended = false
    while (pos + 8 <= bytes.length) {
      const len = view.getUint32(pos)
      const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
      const data = bytes.subarray(pos + 8, pos + 8 + len)
      if (data.length !== len) return null
      if (type === 'IHDR') {
        width = view.getUint32(pos + 8)
        height = view.getUint32(pos + 12)
        const depth = data[8]
        colorType = data[9]
        if (depth !== 8 || data[12] !== 0 || !(colorType in CHANNELS)) return null
      } else if (type === 'PLTE') palette = data
      else if (type === 'tRNS') paletteAlpha = data
      else if (type === 'IDAT') idat.push(data)
      else if (type === 'IEND') {
        ended = true
        break
      }
      pos += 12 + len
    }
    if (!ended || !width || !height || width * height > MAX_PIXELS) return null
    if (colorType === 3 && !palette) return null
    const total = idat.reduce((n, d) => n + d.length, 0)
    const joined = new Uint8Array(total)
    let off = 0
    for (const d of idat) {
      joined.set(d, off)
      off += d.length
    }
    const raw = await inflate(joined)
    const bpp = CHANNELS[colorType]
    const stride = width * bpp
    if (raw.length < height * (stride + 1)) return null
    const cur = new Uint8Array(stride)
    let prev = new Uint8Array(stride)
    const out = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)]
      const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0
        const b = prev[i]
        const c = i >= bpp ? prev[i - bpp] : 0
        let pred: number
        switch (filter) {
          case 0:
            pred = 0
            break
          case 1:
            pred = a
            break
          case 2:
            pred = b
            break
          case 3:
            pred = (a + b) >> 1
            break
          case 4: {
            // Paeth
            const p = a + b - c
            const pa = Math.abs(p - a)
            const pb = Math.abs(p - b)
            const pc = Math.abs(p - c)
            pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
            break
          }
          default:
            return null
        }
        cur[i] = (line[i] + pred) & 0xff
      }
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4
        const s = x * bpp
        if (colorType === 6) out.set(cur.subarray(s, s + 4), o)
        else if (colorType === 2) out.set([cur[s], cur[s + 1], cur[s + 2], 255], o)
        else if (colorType === 0) out.set([cur[s], cur[s], cur[s], 255], o)
        else if (colorType === 4) out.set([cur[s], cur[s], cur[s], cur[s + 1]], o)
        else {
          const idx = cur[s]
          const p = palette!
          if (idx * 3 + 2 >= p.length) return null
          const alpha = paletteAlpha && idx < paletteAlpha.length ? paletteAlpha[idx] : 255
          out.set([p[idx * 3], p[idx * 3 + 1], p[idx * 3 + 2], alpha], o)
        }
      }
      prev = cur.slice()
    }
    return { width, height, channels: 4, data: out }
  } catch {
    return null
  }
}

/** Plain-text PPM (`P3`), as `magick … -compress none ppm:-` prints it. */
export function parsePlainPpm(text: string): Pixels | null {
  const words = text
    .replace(/#[^\n]*/g, ' ')
    .trim()
    .split(/\s+/)
  if (words[0] !== 'P3') return null
  const [width, height, max] = words.slice(1, 4).map(Number)
  if (![width, height, max].every((n) => Number.isInteger(n) && n > 0) || max > 65535) return null
  const count = width * height * 3
  if (count > MAX_PIXELS * 3) return null
  const values = words.slice(4, 4 + count)
  if (values.length < count) return null
  const data = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    const v = Number(values[i])
    if (!Number.isFinite(v)) return null
    data[i] = Math.round((Math.min(max, Math.max(0, v)) / max) * 255)
  }
  return { width, height, channels: 3, data }
}
