/**
 * Minimal raster image sniffing (format + dimensions from the header bytes).
 * Used to validate attachment content regardless of the claimed mime type and
 * as a fallback when Electron's nativeImage cannot decode a format.
 */

export interface ImageInfo {
  mime: string
  width: number
  height: number
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/avif': 'avif',
  'image/tiff': 'tiff',
}

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
}

/** File extension for a supported raster mime type, or null (SVG and non-images are rejected). */
export function extForMime(mime: string): string | null {
  return MIME_TO_EXT[mime.toLowerCase()] ?? null
}

/** Raster mime type for a file path by extension, or null. */
export function mimeForPath(filePath: string): string | null {
  const base = filePath.split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  return EXT_TO_MIME[base.slice(dot + 1).toLowerCase()] ?? null
}

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false
  return bytes.every((b, i) => buf[offset + i] === b)
}

function ascii(buf: Buffer, offset: number, length: number): string {
  if (buf.length < offset + length) return ''
  return buf.toString('ascii', offset, offset + length)
}

function sniffJpeg(buf: Buffer): ImageInfo | null {
  let i = 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++
      continue
    }
    const marker = buf[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isSof) {
      return { mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    }
    i += 2 + buf.readUInt16BE(i + 2)
  }
  return { mime: 'image/jpeg', width: 0, height: 0 }
}

function sniffWebp(buf: Buffer): ImageInfo | null {
  const chunk = ascii(buf, 12, 4)
  if (chunk === 'VP8X' && buf.length >= 30) {
    return {
      mime: 'image/webp',
      width: buf.readUIntLE(24, 3) + 1,
      height: buf.readUIntLE(27, 3) + 1,
    }
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21)
    return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return {
      mime: 'image/webp',
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    }
  }
  return { mime: 'image/webp', width: 0, height: 0 }
}

/**
 * Detects a raster image by its magic bytes. Returns null when the buffer is not
 * a recognised image. Width/height are 0 when the header could not be parsed.
 */
export function sniffImage(buf: Buffer): ImageInfo | null {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    if (buf.length < 24) return { mime: 'image/png', width: 0, height: 0 }
    return { mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (ascii(buf, 0, 4) === 'GIF8') {
    if (buf.length < 10) return { mime: 'image/gif', width: 0, height: 0 }
    return { mime: 'image/gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  }
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return sniffJpeg(buf)
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') return sniffWebp(buf)
  if (ascii(buf, 0, 2) === 'BM' && buf.length >= 26) {
    return {
      mime: 'image/bmp',
      width: Math.abs(buf.readInt32LE(18)),
      height: Math.abs(buf.readInt32LE(22)),
    }
  }
  if (startsWith(buf, [0x00, 0x00, 0x01, 0x00]))
    return { mime: 'image/x-icon', width: 0, height: 0 }
  if (ascii(buf, 4, 8) === 'ftypavif') return { mime: 'image/avif', width: 0, height: 0 }
  if (startsWith(buf, [0x49, 0x49, 0x2a, 0x00]) || startsWith(buf, [0x4d, 0x4d, 0x00, 0x2a])) {
    return { mime: 'image/tiff', width: 0, height: 0 }
  }
  return null
}
