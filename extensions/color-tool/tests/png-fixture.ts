// cspell:words IDAT IEND IHDR PLTE
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export interface PngOptions {
  /** 2 = RGB, 6 = RGBA, 0 = gray, 3 = palette. */
  colorType?: 0 | 2 | 3 | 6
  /** Filter type used on every row (0…4). */
  filter?: number
  palette?: Array<[number, number, number]>
  /** Alpha per palette entry (tRNS). */
  paletteAlpha?: number[]
}

/** PNG encoder for tests (web streams, no Node built-ins): 8-bit, non-interlaced, one filter type for every row. */
export async function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => number[],
  opts: PngOptions = {}
): Promise<Uint8Array> {
  const colorType = opts.colorType ?? 6
  const bpp = { 0: 1, 2: 3, 3: 1, 6: 4 }[colorType]
  const filter = opts.filter ?? 0
  const raw = new Uint8Array(height * (1 + width * bpp))
  const rows: Uint8Array[] = []
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(width * bpp)
    for (let x = 0; x < width; x++) row.set(pixel(x, y).slice(0, bpp), x * bpp)
    rows.push(row)
  }
  for (let y = 0; y < height; y++) {
    const row = rows[y]
    const prev = y > 0 ? rows[y - 1] : new Uint8Array(row.length)
    const off = y * (1 + row.length)
    raw[off] = filter
    for (let i = 0; i < row.length; i++) {
      const a = i >= bpp ? row[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let pred = 0
      if (filter === 1) pred = a
      else if (filter === 2) pred = b
      else if (filter === 3) pred = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      raw[off + 1 + i] = (row[i] - pred) & 0xff
    }
  }
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, width)
  v.setUint32(4, height)
  ihdr.set([8, colorType, 0, 0, 0], 8)
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
  ]
  if (opts.palette) parts.push(chunk('PLTE', new Uint8Array(opts.palette.flat())))
  if (opts.paletteAlpha) parts.push(chunk('tRNS', new Uint8Array(opts.paletteAlpha)))
  const idat = await deflate(raw)
  // Split IDAT in two to exercise concatenation.
  const half = idat.length >> 1
  parts.push(chunk('IDAT', idat.subarray(0, half)), chunk('IDAT', idat.subarray(half)))
  parts.push(chunk('IEND', new Uint8Array()))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of parts) {
    out.set(p, pos)
    pos += p.length
  }
  return out
}

/** Three vertical blocks: orange (50%), violet (30%), white (20%). */
export function threeBlocks(x: number, width: number): number[] {
  if (x < width * 0.5) return [255, 136, 0, 255]
  if (x < width * 0.8) return [124, 58, 237, 255]
  return [255, 255, 255, 255]
}
