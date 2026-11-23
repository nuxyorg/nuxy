import { describe, it, expect } from 'vitest'
import { formatBytes, formatMbps, formatMs, overallProgress } from '../utils/format.ts'

describe('formatMbps', () => {
  it('shows one decimal under 100 and whole numbers above', () => {
    expect(formatMbps(9.534, 'en')).toBe('9.5')
    expect(formatMbps(52.04, 'en')).toBe('52.0')
    expect(formatMbps(480.6, 'en')).toBe('481')
    expect(formatMbps(1234.4, 'en')).toBe('1,234')
  })
  it('uses the locale separators', () => {
    expect(formatMbps(9.534, 'tr')).toBe('9,5')
  })
})

describe('formatMs', () => {
  it('shows one decimal under 10 ms', () => {
    expect(formatMs(1.46, 'en')).toBe('1.5')
    expect(formatMs(12.4, 'en')).toBe('12')
  })
})

describe('formatBytes', () => {
  it('uses decimal units', () => {
    expect(formatBytes(950, 'en')).toBe('950 B')
    expect(formatBytes(1_500, 'en')).toBe('1.5 kB')
    expect(formatBytes(312_000_000, 'en')).toBe('312 MB')
    expect(formatBytes(1_250_000_000, 'en')).toBe('1.3 GB')
  })
})

describe('overallProgress', () => {
  it('spreads the phases over 0…100: ping a tenth, then download and upload', () => {
    expect(overallProgress('latency', 0)).toBe(0)
    expect(overallProgress('latency', 1)).toBe(10)
    expect(overallProgress('download', 0.5)).toBe(32.5)
    expect(overallProgress('upload', 1)).toBe(100)
  })
})
