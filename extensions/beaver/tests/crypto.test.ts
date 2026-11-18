import { describe, it, expect } from 'vitest'
import {
  b64urlDecode,
  b64urlEncode,
  computeKeyId,
  decryptEnvelope,
  encryptEnvelope,
  importPairingKey,
  pairingCode,
  parsePairingCode,
} from '../utils/crypto.ts'

const raw = new Uint8Array(32).map((_, i) => i)

describe('base64url', () => {
  it('round-trips without padding', () => {
    const bytes = new Uint8Array([251, 255, 0, 1, 2])
    const text = b64urlEncode(bytes)
    expect(text).not.toMatch(/[+/=]/)
    expect(b64urlDecode(text)).toEqual(bytes)
  })

  it('rejects characters outside the alphabet', () => {
    expect(b64urlDecode('ab+c')).toBeNull()
    expect(b64urlDecode('ab c')).toBeNull()
    expect(b64urlDecode('abc=')).toBeNull()
  })
})

describe('pairing code', () => {
  it('is beaver1:<base64url key> and parses back', () => {
    const code = pairingCode(raw)
    expect(code.startsWith('beaver1:')).toBe(true)
    expect(parsePairingCode(code)).toEqual(raw)
  })

  it('rejects other prefixes and lengths', () => {
    expect(parsePairingCode('beaver2:' + b64urlEncode(raw))).toBeNull()
    expect(parsePairingCode('beaver1:' + b64urlEncode(raw.slice(0, 31)))).toBeNull()
    expect(parsePairingCode('nope')).toBeNull()
  })

  it('keyId is the first 8 hex chars of SHA-256(key)', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw))
    const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
    expect(await computeKeyId(raw)).toBe(hex.slice(0, 8))
  })
})

describe('envelope', () => {
  it('decrypts what was encrypted for the same path', async () => {
    const key = await importPairingKey(raw)
    const d = await encryptEnvelope(key, 'media', '{"v":1}')
    const out = await decryptEnvelope(key, 'media', d)
    expect(out?.plaintext).toBe('{"v":1}')
    expect(out?.iv).toMatch(/^[A-Za-z0-9_-]{16}$/)
  })

  it('binds the ciphertext to the path (AAD)', async () => {
    const key = await importPairingKey(raw)
    const d = await encryptEnvelope(key, 'tab-closed', '{"v":1}')
    expect(await decryptEnvelope(key, 'media', d)).toBeNull()
  })

  it('rejects a wrong key, tampering and junk', async () => {
    const key = await importPairingKey(raw)
    const other = await importPairingKey(new Uint8Array(32).fill(7))
    const d = await encryptEnvelope(key, 'media', '{"v":1}')
    expect(await decryptEnvelope(other, 'media', d)).toBeNull()
    const bytes = b64urlDecode(d)!
    bytes[bytes.length - 1] ^= 1
    expect(await decryptEnvelope(key, 'media', b64urlEncode(bytes))).toBeNull()
    expect(await decryptEnvelope(key, 'media', 'short')).toBeNull()
    expect(await decryptEnvelope(key, 'media', '!!!')).toBeNull()
  })

  it('uses a fresh IV per packet', async () => {
    const key = await importPairingKey(raw)
    const a = await encryptEnvelope(key, 'media', 'x')
    const b = await encryptEnvelope(key, 'media', 'x')
    expect(a).not.toBe(b)
  })
})
