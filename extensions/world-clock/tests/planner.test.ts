/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import {
  workClass,
  workTagVariant,
  plannerCopyText,
  formatDiff,
  placeLabel,
} from '../utils/planner.ts'

const t = (key: string, vars: Record<string, string | number> = {}, count?: number): string => {
  const table: Record<string, string> = {
    'diff.same': 'same time',
    'diff.hours': count === 1 ? '{sign}{count} hour' : '{sign}{count} hours',
    'diff.hm': '{sign}{h}:{mm} h',
  }
  return (table[key] ?? key).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''))
}

describe('working hours', () => {
  const at = (h: number, m = 0) => Date.UTC(2026, 10, 10, h, m) // UTC wall clock
  it.each([
    [9, 0, 'work'],
    [17, 59, 'work'],
    [18, 0, 'edge'],
    [21, 59, 'edge'],
    [22, 0, 'off'],
    [3, 0, 'off'],
    [7, 0, 'edge'],
    [8, 59, 'edge'],
    [6, 59, 'off'],
  ] as const)('%i:%i → %s', (h, m, expected) => {
    expect(workClass(at(h, m), 'UTC')).toBe(expected)
  })

  it('maps classes to nuxy-tag variants', () => {
    expect(workTagVariant('work')).toBe('green')
    expect(workTagVariant('edge')).toBe('orange')
    expect(workTagVariant('off')).toBe('red')
  })

  it('evaluates in the city zone', () => {
    // 12:00 UTC = 15:00 Istanbul (work), 21:00 Tokyo (edge), 07:00 New York (edge)
    const noon = Date.UTC(2026, 10, 10, 12)
    expect(workClass(noon, 'Europe/Istanbul')).toBe('work')
    expect(workClass(noon, 'Asia/Tokyo')).toBe('edge')
    expect(workClass(noon, 'America/New_York')).toBe('edge')
    expect(workClass(noon, 'Pacific/Auckland')).toBe('off') // 01:00
  })
})

describe('planner text', () => {
  it('joins every place with =', () => {
    const at = Date.UTC(2026, 10, 10, 12)
    const text = plannerCopyText(
      at,
      [
        { name: 'İstanbul', tz: 'Europe/Istanbul' },
        { name: 'Tokyo', tz: 'Asia/Tokyo' },
        { name: 'New York', tz: 'America/New_York' },
      ],
      'tr',
      false
    )
    expect(text).toBe('15:00 İstanbul = 21:00 Tokyo = 07:00 New York')
  })

  it('formats offsets between zones', () => {
    expect(formatDiff(360, t)).toBe('+6 hours')
    expect(formatDiff(-60, t)).toBe('-1 hour')
    expect(formatDiff(0, t)).toBe('same time')
    expect(formatDiff(150, t)).toBe('+2:30 h')
    expect(formatDiff(-570, t)).toBe('-9:30 h')
  })

  it('labels places', () => {
    expect(placeLabel({ kind: 'local', tz: 'Europe/Istanbul' })).toBe('Istanbul')
    expect(
      placeLabel({
        kind: 'city',
        city: { id: 'x', name: 'Tokyo', tz: 'Asia/Tokyo', source: 'builtin' },
      })
    ).toBe('Tokyo')
  })
})
