import { describe, it, expect } from 'vitest'
import { sniffImage, extForMime, mimeForPath } from './image-info.js'

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function gif(width: number, height: number): Buffer {
  const buf = Buffer.alloc(16)
  buf.write('GIF89a', 0, 'ascii')
  buf.writeUInt16LE(width, 6)
  buf.writeUInt16LE(height, 8)
  return buf
}

function jpeg(width: number, height: number): Buffer {
  // SOI, APP0 (length 16), SOF0
  const app0 = Buffer.alloc(18)
  app0[0] = 0xff
  app0[1] = 0xe0
  app0.writeUInt16BE(16, 2)
  const sof = Buffer.alloc(11)
  sof[0] = 0xff
  sof[1] = 0xc0
  sof.writeUInt16BE(17, 2)
  sof[4] = 8
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])
}

function webpVp8x(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUIntLE(width - 1, 24, 3)
  buf.writeUIntLE(height - 1, 27, 3)
  return buf
}

function bmp(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('BM', 0, 'ascii')
  buf.writeInt32LE(width, 18)
  buf.writeInt32LE(-height, 22)
  return buf
}

describe('sniffImage', () => {
  it('reads PNG dimensions', () => {
    expect(sniffImage(png(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 })
  })

  it('reads GIF dimensions', () => {
    expect(sniffImage(gif(32, 16))).toEqual({ mime: 'image/gif', width: 32, height: 16 })
  })

  it('reads JPEG dimensions from the SOF marker', () => {
    expect(sniffImage(jpeg(1920, 1080))).toEqual({ mime: 'image/jpeg', width: 1920, height: 1080 })
  })

  it('reads WebP (VP8X) dimensions', () => {
    expect(sniffImage(webpVp8x(300, 200))).toEqual({ mime: 'image/webp', width: 300, height: 200 })
  })

  it('reads BMP dimensions (top-down rows)', () => {
    expect(sniffImage(bmp(10, 20))).toEqual({ mime: 'image/bmp', width: 10, height: 20 })
  })

  it('returns null for non-images', () => {
    expect(sniffImage(Buffer.from('hello world, not an image'))).toBeNull()
    expect(sniffImage(Buffer.alloc(0))).toBeNull()
  })
})

describe('extForMime / mimeForPath', () => {
  it('maps mime types to file extensions', () => {
    expect(extForMime('image/png')).toBe('png')
    expect(extForMime('image/jpeg')).toBe('jpg')
    expect(extForMime('image/svg+xml')).toBeNull()
  })

  it('maps raster file paths to mime types', () => {
    expect(mimeForPath('/a/b/c.JPEG')).toBe('image/jpeg')
    expect(mimeForPath('/a/b/c.webp')).toBe('image/webp')
    expect(mimeForPath('/a/b/c.svg')).toBeNull()
    expect(mimeForPath('/a/b/c')).toBeNull()
  })
})
