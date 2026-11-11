/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import { parseInlineQuery, parseTimeIn, parseToolQuery } from '../utils/query.ts'
import { CityIndex } from '../utils/cities.ts'
import { parseGWeatherOutput } from '../utils/gweather.ts'
import { wallClock } from '../utils/tz.ts'
import fixture from './fixtures/gweather-cities.ts'

const index = new CityIndex(parseGWeatherOutput(JSON.stringify(fixture))!)
const LOCAL = 'Europe/Istanbul'
// Tue 10 Nov 2026, 14:32 in Istanbul
const NOW = new Date(Date.UTC(2026, 10, 10, 11, 32))
const opts = { now: NOW, localTz: LOCAL }

function placeName(p: { kind: string; city?: { name: string } }): string {
  return p.kind === 'local' ? 'local' : p.city!.name
}

describe('inline query: clock card', () => {
  it.each([
    'tokyo',
    'Tokyo saat',
    'saat tokyo',
    'time in tokyo',
    'tokyo time',
    "tokyo'da saat kaç?",
  ])('%s', (q) => {
    const r = parseInlineQuery(q, index, opts)
    expect(r?.kind).toBe('clock')
    expect(r?.kind === 'clock' && r.city.name).toBe('Tokyo')
  })

  it('ignores text that only contains a city', () => {
    expect(parseInlineQuery('tokyo drift', index, opts)).toBeNull()
    expect(parseInlineQuery('tok', index, opts)).toBeNull()
    expect(parseInlineQuery('', index, opts)).toBeNull()
  })

  it.each(['saat', 'time', 'Saat?', 'world clock'])('%s → list card', (q) => {
    expect(parseInlineQuery(q, index, opts)?.kind).toBe('list')
  })
})

describe('inline query: conversion', () => {
  function convert(q: string) {
    const r = parseInlineQuery(q, index, opts)
    if (r?.kind !== 'convert') throw new Error(`not a conversion: ${q}`)
    return { source: placeName(r.source), target: placeName(r.target), at: r.at }
  }

  it('X → Y: honours the source city (old bug)', () => {
    const r = convert('istanbul 15:00 → tokyo')
    expect(r).toMatchObject({ source: 'Istanbul', target: 'Tokyo' })
    expect(r.at.toISOString()).toBe('2026-11-10T12:00:00.000Z')
    const back = convert('tokyo 15:00 -> istanbul')
    expect(back.source).toBe('Tokyo')
    expect(back.at.toISOString()).toBe('2026-11-10T06:00:00.000Z')
  })

  it('X in Y', () => {
    expect(convert('3pm istanbul in new york')).toMatchObject({
      source: 'Istanbul',
      target: 'New York',
    })
    expect(convert('15:00 in tokyo')).toMatchObject({ source: 'local', target: 'Tokyo' })
  })

  it("Y'de X and Turkish case suffixes", () => {
    expect(convert("tokyo'da 15:00")).toMatchObject({ source: 'local', target: 'Tokyo' })
    expect(convert("new york'tan 9:00 istanbul'a")).toMatchObject({
      source: 'New York',
      target: 'Istanbul',
    })
  })

  it('bare time + city converts local time to that city', () => {
    expect(convert('15:00 tokyo')).toMatchObject({ source: 'local', target: 'Tokyo' })
    expect(convert('15:00 tokyo new york')).toMatchObject({ source: 'Tokyo', target: 'New York' })
  })

  it('needs a city and a clock time', () => {
    expect(parseInlineQuery('15:00', index, opts)).toBeNull()
    expect(parseInlineQuery('10dk tokyo', index, opts)).toBeNull()
    expect(parseInlineQuery('15:00 tokyo banana', index, opts)).toBeNull()
  })
})

describe('DST for arbitrary dates', () => {
  // NY switches to EDT on Sun 8 Mar 2026 and back to EST on Sun 1 Nov 2026; Istanbul is UTC+3 all year.
  const winter = { now: new Date(Date.UTC(2026, 1, 20, 9)), localTz: LOCAL }

  function nyHour(q: string, o = winter): number {
    const r = parseInlineQuery(q, index, o)
    if (r?.kind !== 'convert') throw new Error(q)
    return wallClock(r.at, 'America/New_York').hour
  }

  it('March changeover', () => {
    expect(nyHour('7 mart 15:00 istanbul → new york')).toBe(7) // EST
    expect(nyHour('9 mart 15:00 istanbul → new york')).toBe(8) // EDT
    expect(nyHour('march 9 3pm istanbul in new york')).toBe(8)
  })

  it('November changeover', () => {
    const autumn = { now: new Date(Date.UTC(2026, 9, 20, 9)), localTz: LOCAL }
    expect(nyHour('31 ekim 15:00 istanbul → new york', autumn)).toBe(8) // EDT
    expect(nyHour('2 kasım 15:00 istanbul → new york', autumn)).toBe(7) // EST
  })

  it('reverse direction uses the source zone date', () => {
    const r = parseInlineQuery('9 mart 08:00 new york → istanbul', index, winter)
    expect(r?.kind === 'convert' && wallClock(r.at, LOCAL).hour).toBe(15)
  })

  it('parseTimeIn resolves relative dates in the source zone', () => {
    // 14:32 in Istanbul is already 21:32 in Tokyo; "yarın" means Tokyo's tomorrow.
    const m = parseTimeIn('yarın 10:00', 'Asia/Tokyo', NOW)!
    expect(m.at.toISOString()).toBe('2026-11-11T01:00:00.000Z')
  })
})

describe('tool query', () => {
  it('reads @sort and planner times', () => {
    const q = parseToolQuery('@sort:name 15:00', index, opts)
    expect(q.sort).toBe('name')
    expect(q.planner?.at.toISOString()).toBe('2026-11-10T12:00:00.000Z')
    expect(q.planner?.source.kind).toBe('local')
    expect(q.text).toBe('')
  })

  it('takes the planner source from a city in the text', () => {
    const q = parseToolQuery('tokyo 09:00', index, opts)
    expect(q.planner?.source.kind === 'city' && q.planner.source.city.name).toBe('Tokyo')
    expect(q.planner?.at.toISOString()).toBe('2026-11-10T00:00:00.000Z')
  })

  it('free text is a filter / search', () => {
    const q = parseToolQuery('lond', index, opts)
    expect(q.planner).toBeNull()
    expect(q.text).toBe('lond')
    expect(q.sort).toBeNull()
  })
})
