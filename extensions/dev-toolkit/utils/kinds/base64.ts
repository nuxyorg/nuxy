// cspell:words unpadded
import type { Conversion, ConversionContext, Kind } from '../../types.ts'

const STANDARD = /^[A-Za-z0-9+/]+={0,2}$/
const URL_SAFE = /^[A-Za-z0-9_-]+={0,2}$/
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const LOOKUP = new Map<string, number>([...ALPHABET].map((c, i) => [c, i]))
LOOKUP.set('-', 62)
LOOKUP.set('_', 63)

/** Bytes of a Base64 or Base64URL string (padding optional); null when it is not one. */
export function decodeBase64(input: string): Uint8Array | null {
  if (!STANDARD.test(input) && !URL_SAFE.test(input)) return null
  const body = input.replace(/=+$/, '')
  const padding = input.length - body.length
  if (body.length % 4 === 1) return null
  if (padding && (body.length + padding) % 4 !== 0) return null
  const out = new Uint8Array(Math.floor((body.length * 3) / 4))
  let bits = 0
  let acc = 0
  let o = 0
  for (const ch of body) {
    acc = (acc << 6) | (LOOKUP.get(ch) ?? 0)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[o++] = (acc >> bits) & 0xff
    }
  }
  return out
}

/** Base64 (or Base64URL, unpadded) of the UTF-8 bytes of `text`, or of raw bytes. */
export function encodeBase64(input: string | Uint8Array, url = false): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63]
    out += i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? ALPHABET[n & 63] : '='
  }
  return url ? out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : out
}

/** Strict UTF-8 text with no control characters (other than tab / newline); else null. */
export function printableUtf8(bytes: Uint8Array): string | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f�]/.test(text)) return null
  return text
}

const SIGNATURES: Array<[string, number[]]> = [
  ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['jpeg', [0xff, 0xd8, 0xff]],
  ['gif', [0x47, 0x49, 0x46, 0x38]],
  ['pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ['gzip', [0x1f, 0x8b]],
  ['zip', [0x50, 0x4b, 0x03, 0x04]],
  ['wasm', [0x00, 0x61, 0x73, 0x6d]],
]

/** A known file type from the first bytes. */
export function fileType(bytes: Uint8Array): string | null {
  for (const [type, sig] of SIGNATURES) {
    if (sig.every((b, i) => bytes[i] === b)) return type
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return 'webp'
  }
  return null
}

const HEX_PREVIEW = 4096

function hex(bytes: Uint8Array): string {
  const shown = bytes.slice(0, HEX_PREVIEW)
  const text = Array.from(shown, (b) => b.toString(16).padStart(2, '0')).join(' ')
  return bytes.length > HEX_PREVIEW ? `${text} …` : text
}

const MAX_DETECT = 4 * 1024 * 1024

export const base64Kind: Kind = {
  kind: 'base64',

  detect(input) {
    if (input.length < 4 || input.length > MAX_DETECT) return 0
    if (/^\d+$/.test(input)) return 0
    const bytes = decodeBase64(input)
    if (!bytes || bytes.length === 0) return 0
    if (fileType(bytes)) return 0.6
    const text = printableUtf8(bytes)
    if (text === null) return 0
    // Short strings, plain words and hex strings decode by accident more often than not.
    if (input.length < 8 || /^[a-z]+$/i.test(input) || /^[0-9a-f]+$/i.test(input)) return 0.3
    return 0.6
  },

  conversions(input: string, ctx: ConversionContext): Conversion[] {
    const { t } = ctx
    const bytes = decodeBase64(input)
    if (!bytes) return []
    const text = printableUtf8(bytes)
    if (text !== null && !fileType(bytes)) {
      return [{ id: 'decode', label: t('base64.decode'), run: () => text, reverse: 'text:base64' }]
    }
    const type = fileType(bytes)
    const size = t('base64.bytes', { count: bytes.length }, bytes.length)
    return [
      {
        id: 'fileType',
        label: t('base64.fileType'),
        run: () =>
          t('base64.fileTypeValue', {
            type: type ? t(`base64.types.${type}`) : t('base64.binary'),
            size,
          }),
      },
      { id: 'hex', label: t('base64.hex'), run: () => hex(bytes) },
    ]
  },
}
