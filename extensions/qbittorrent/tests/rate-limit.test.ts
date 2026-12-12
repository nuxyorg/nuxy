// cspell:words Sınırsız kbps
import { describe, it, expect } from 'vitest'
import {
  RATE_PRESETS,
  formatRateLimit,
  normalizeRateLimit,
  parseRateLimit,
  stepRatePreset,
} from '../utils/rate-limit.ts'

const K = 1024
const M = 1024 * 1024

describe('parseRateLimit', () => {
  it('reads unlimited words and zero as 0', () => {
    for (const input of ['0', '0k', '∞', 'inf', 'unlimited', 'Sınırsız', 'none', '-']) {
      expect(parseRateLimit(input)).toBe(0)
    }
  })

  it('treats a bare number as KB/s', () => {
    expect(parseRateLimit('500')).toBe(500 * K)
    expect(parseRateLimit(' 250 ')).toBe(250 * K)
  })

  it('reads k / m / g suffixes in any common spelling', () => {
    expect(parseRateLimit('500k')).toBe(500 * K)
    expect(parseRateLimit('500 KB/s')).toBe(500 * K)
    expect(parseRateLimit('500KiB/s')).toBe(500 * K)
    expect(parseRateLimit('500kbps')).toBe(500 * K)
    expect(parseRateLimit('2m')).toBe(2 * M)
    expect(parseRateLimit('2 MB')).toBe(2 * M)
    expect(parseRateLimit('1g')).toBe(1024 * M)
  })

  it('accepts decimals with a dot or a comma', () => {
    expect(parseRateLimit('1.5m')).toBe(Math.round(1.5 * M))
    expect(parseRateLimit('1,5 MB')).toBe(Math.round(1.5 * M))
  })

  it('reads a plain b suffix as bytes', () => {
    expect(parseRateLimit('2048b')).toBe(2048)
    expect(parseRateLimit('2048 B/s')).toBe(2048)
  })

  it('returns null for anything else', () => {
    for (const input of ['', '   ', 'abc', '-5', '5x', '1.2.3', 'k', 'magnet:?xt=urn:btih:abc']) {
      expect(parseRateLimit(input)).toBeNull()
    }
  })
})

describe('normalizeRateLimit', () => {
  it('maps qBittorrent "no limit" values (-1, 0, junk) to 0', () => {
    expect(normalizeRateLimit(-1)).toBe(0)
    expect(normalizeRateLimit(0)).toBe(0)
    expect(normalizeRateLimit(undefined)).toBe(0)
    expect(normalizeRateLimit(Number.NaN)).toBe(0)
    expect(normalizeRateLimit(512000)).toBe(512000)
  })
})

describe('formatRateLimit', () => {
  it('uses the unlimited label for 0', () => {
    expect(formatRateLimit(0, 'Unlimited')).toBe('Unlimited')
  })

  it('formats a limit as a speed', () => {
    expect(formatRateLimit(500 * K, 'Unlimited')).toBe('500 KB/s')
    expect(formatRateLimit(2 * M, 'Unlimited')).toBe('2.0 MB/s')
  })
})

describe('stepRatePreset', () => {
  it('starts with unlimited and grows', () => {
    expect(RATE_PRESETS[0]).toBe(0)
    for (let i = 1; i < RATE_PRESETS.length; i += 1) {
      expect(RATE_PRESETS[i]).toBeGreaterThan(RATE_PRESETS[i - 1])
    }
  })

  it('moves to the next / previous preset', () => {
    expect(stepRatePreset(0, 1)).toBe(RATE_PRESETS[1])
    expect(stepRatePreset(RATE_PRESETS[1], -1)).toBe(0)
  })

  it('stays at the ends', () => {
    expect(stepRatePreset(0, -1)).toBe(0)
    const last = RATE_PRESETS[RATE_PRESETS.length - 1]
    expect(stepRatePreset(last, 1)).toBe(last)
  })

  it('snaps a custom value to the nearest preset in the step direction', () => {
    expect(stepRatePreset(300 * K, 1)).toBe(500 * K)
    expect(stepRatePreset(300 * K, -1)).toBe(250 * K)
  })
})
