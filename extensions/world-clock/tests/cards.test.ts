import { describe, it, expect } from 'vitest'
import { clockCard, type CardContext } from '../utils/cards.ts'
import type { City } from '../types.ts'

const t = (key: string, vars: Record<string, string | number> = {}, count?: number): string => {
  const table: Record<string, string> = {
    'diff.same': 'same time',
    'diff.hours': count === 1 ? '{sign}{count} hour' : '{sign}{count} hours',
    'diff.hm': '{sign}{h}:{mm} h',
    'day.tomorrow': 'tomorrow',
    'day.yesterday': 'yesterday',
    'card.clockTitle': '{weekday} · {diff} · {tz}',
  }
  return (table[key] ?? key).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''))
}

const city: City = {
  id: 'los-angeles',
  name: 'LA',
  tz: 'America/Los_Angeles',
  lat: 34.05,
  lon: -118.25,
  source: 'builtin',
}

function ctx(overrides: Partial<CardContext> = {}): CardContext {
  return {
    t,
    locale: 'en-US',
    hour12: false,
    localTz: 'Europe/Istanbul',
    now: new Date('2026-11-24T15:34:00Z'),
    ...overrides,
  }
}

describe('clockCard', () => {
  it('uses weekday · diff as the subtitle without the IANA zone', () => {
    const card = clockCard(city, ctx())
    expect(card.title).not.toContain('America/Los_Angeles')
    expect(card.title).toMatch(/·/)
    expect(card.value).toMatch(/^LA /)
  })
})
