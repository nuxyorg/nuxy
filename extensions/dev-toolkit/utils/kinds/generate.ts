// cspell:words ABCDEFGHJKMNPQRSTVWXYZ Crockford CROCKFORD
import type { Conversion, Kind } from '../../types.ts'
import { encodeBase64 } from './base64.ts'

/** Cryptographically random bytes (never `Math.random`). */
export function randomBytes(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

function formatUuid(bytes: Uint8Array): string {
  const h = toHex(bytes)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function generateUuidV4(): string {
  const b = randomBytes(16)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  return formatUuid(b)
}

/** UUID v7: 48-bit Unix ms, then random bits (RFC 9562). */
export function generateUuidV7(now: number): string {
  const b = randomBytes(16)
  let ms = Math.floor(now)
  for (let i = 5; i >= 0; i--) {
    b[i] = ms % 256
    ms = Math.floor(ms / 256)
  }
  b[6] = (b[6] & 0x0f) | 0x70
  b[8] = (b[8] & 0x3f) | 0x80
  return formatUuid(b)
}

export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** ULID: 10 characters of time, 16 of randomness (Crockford Base32). */
export function generateUlid(now: number): string {
  let time = ''
  let ms = Math.floor(now)
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[ms % 32] + time
    ms = Math.floor(ms / 32)
  }
  const random = Array.from(randomBytes(16), (b) => CROCKFORD[b & 31]).join('')
  return time + random
}

/** 32 random bytes as hex or Base64URL. */
export function randomToken(encoding: 'hex' | 'base64url'): string {
  const bytes = randomBytes(32)
  return encoding === 'hex' ? toHex(bytes) : encodeBase64(bytes, true)
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const SYMBOLS = '!#$%&*+-=?@^_~'

/** A password of `length` characters, sampled without modulo bias. */
export function generatePassword(length: number, symbols: boolean): string {
  const alphabet = symbols ? LETTERS + SYMBOLS : LETTERS
  const limit = 256 - (256 % alphabet.length)
  let out = ''
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < limit) out += alphabet[b % alphabet.length]
      if (out.length === length) break
    }
  }
  return out
}

export const generateKind: Kind = {
  kind: 'generate',

  detect(input) {
    return input.trim() === '' ? 1 : 0
  },

  conversions(_input, ctx): Conversion[] {
    const { t, settings } = ctx
    return [
      { id: 'uuid7', label: t('generate.uuid7'), run: () => generateUuidV7(Date.now()) },
      { id: 'uuid4', label: t('generate.uuid4'), run: generateUuidV4 },
      { id: 'ulid', label: t('generate.ulid'), run: () => generateUlid(Date.now()) },
      { id: 'tokenHex', label: t('generate.tokenHex'), run: () => randomToken('hex') },
      { id: 'tokenB64', label: t('generate.tokenB64'), run: () => randomToken('base64url') },
      {
        id: 'password',
        label: t('generate.password', { length: settings.passwordLength }),
        run: () => generatePassword(settings.passwordLength, settings.passwordSymbols),
      },
      { id: 'unix', label: t('generate.unix'), run: () => String(Math.floor(ctx.now / 1000)) },
    ]
  },
}
