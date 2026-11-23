// cspell:words HJKMNP
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  generateKind,
  generatePassword,
  generateUuidV4,
  generateUuidV7,
  generateUlid,
  randomToken,
} from '../utils/kinds/generate.ts'
import { ctx, find, ids, NOW, value } from './helpers.ts'

afterEach(() => vi.restoreAllMocks())

describe('generate kind', () => {
  it('lists the generators for the empty query', () => {
    expect(ids(generateKind, '')).toEqual([
      'uuid7',
      'uuid4',
      'ulid',
      'tokenHex',
      'tokenB64',
      'password',
      'unix',
    ])
    expect(generateKind.detect('')).toBe(1)
    expect(generateKind.detect('x')).toBe(0)
  })

  it('generates valid identifiers', async () => {
    expect(await value(generateKind, '', 'uuid4')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(generateUuidV7(NOW)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(generateUlid(NOW)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(generateUuidV4()).not.toBe(generateUuidV4())
  })

  it('makes 32-byte tokens', () => {
    expect(randomToken('hex')).toMatch(/^[0-9a-f]{64}$/)
    expect(randomToken('base64url')).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('uses crypto.getRandomValues, never Math.random', () => {
    const random = vi.spyOn(Math, 'random')
    const crypto = vi.spyOn(globalThis.crypto, 'getRandomValues')
    generateUuidV4()
    generateUuidV7(NOW)
    generateUlid(NOW)
    randomToken('hex')
    generatePassword(24, true)
    expect(random).not.toHaveBeenCalled()
    expect(crypto).toHaveBeenCalled()
  })

  it('passwords follow the settings', async () => {
    expect(generatePassword(32, false)).toMatch(/^[A-Za-z0-9]{32}$/)
    const withSymbols = Array.from({ length: 20 }, () => generatePassword(64, true)).join('')
    expect(withSymbols).toMatch(/[^A-Za-z0-9]/)
    const c = ctx({ settings: { ...ctx().settings, passwordLength: 16, passwordSymbols: false } })
    expect(find(generateKind, '', 'password', c).label).toBe('Password (16 characters)')
    expect(await value(generateKind, '', 'password', c)).toMatch(/^[A-Za-z0-9]{16}$/)
  })

  it('the current Unix time', async () => {
    expect(await value(generateKind, '', 'unix')).toBe(String(NOW / 1000))
  })
})
