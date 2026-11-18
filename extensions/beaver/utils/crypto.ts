/**
 * Beaver envelope crypto (WebCrypto only — no Node imports).
 *
 * Pairing code: `beaver1:<base64url 32-byte key>`. keyId: first 8 hex chars
 * of SHA-256(key). Envelope `d`: base64url(iv ‖ ciphertext ‖ tag), AES-256-GCM,
 * 12-byte IV, 128-bit tag, AAD `beaver/v1/<path>`.
 */

export const PAIRING_PREFIX = 'beaver1:'
export const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const B64URL_RE = /^[A-Za-z0-9_-]*$/
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export function b64urlEncode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += ALPHABET[n & 63]
  }
  return out
}

export function b64urlDecode(text: string): Uint8Array | null {
  if (!B64URL_RE.test(text) || text.length % 4 === 1) return null
  const out = new Uint8Array(Math.floor((text.length * 3) / 4))
  let bits = 0
  let value = 0
  let o = 0
  for (const ch of text) {
    value = (value << 6) | ALPHABET.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[o++] = (value >> bits) & 0xff
    }
  }
  return out.subarray(0, o)
}

export function pairingCode(raw: Uint8Array): string {
  return PAIRING_PREFIX + b64urlEncode(raw)
}

export function parsePairingCode(code: string): Uint8Array | null {
  if (typeof code !== 'string' || !code.startsWith(PAIRING_PREFIX)) return null
  const raw = b64urlDecode(code.slice(PAIRING_PREFIX.length).trim())
  return raw && raw.length === KEY_BYTES ? raw : null
}

export async function computeKeyId(raw: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', own(raw)))
  return [...digest.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateKey(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES))
}

export function importPairingKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', own(raw), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}

/** A copy backed by a plain ArrayBuffer (what WebCrypto's BufferSource type wants). */
function own(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes)
}

function aad(path: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`beaver/v1/${path}`)
}

/** Encrypts `plaintext` for `path`; returns the `d` query value. */
export async function encryptEnvelope(
  key: CryptoKey,
  path: string,
  plaintext: string
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad(path), tagLength: 128 },
      key,
      new TextEncoder().encode(plaintext)
    )
  )
  const out = new Uint8Array(IV_BYTES + sealed.length)
  out.set(iv)
  out.set(sealed, IV_BYTES)
  return b64urlEncode(out)
}

/**
 * Decrypts and authenticates a `d` value for `path`. Returns the plaintext
 * and the IV (base64url, for the replay cache), or null when anything is off.
 */
export async function decryptEnvelope(
  key: CryptoKey,
  path: string,
  d: string
): Promise<{ plaintext: string; iv: string } | null> {
  const bytes = b64urlDecode(d)
  if (!bytes || bytes.length < IV_BYTES + TAG_BYTES) return null
  const iv = own(bytes.subarray(0, IV_BYTES))
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad(path), tagLength: 128 },
      key,
      own(bytes.subarray(IV_BYTES))
    )
    return {
      plaintext: new TextDecoder('utf-8', { fatal: true }).decode(plain),
      iv: b64urlEncode(iv),
    }
  } catch {
    return null
  }
}
