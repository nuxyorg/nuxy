// cspell:words Durumu Hava bugün cuma hava weatherford yarin yarın
import { describe, it, expect } from 'vitest'
import { parseInlineQuery, parseToolQuery } from '../utils/query.ts'

// Tuesday 10 Nov 2026, 12:00 local
const NOW = new Date(2026, 10, 10, 12, 0)

describe('parseInlineQuery', () => {
  it.each([
    ['hava', '', 0],
    ['weather', '', 0],
    ['Hava Durumu', '', 0],
    ['hava ankara', 'ankara', 0],
    ['ankara hava yarın', 'ankara', 1],
    ['ankara hava yarin', 'ankara', 1],
    ["ankara'da hava", 'ankara', 0],
    ['weather tomorrow', '', 1],
    ['weather in london', 'london', 0],
    ['new york weather friday', 'new york', 3],
    ['hava cuma', '', 3],
    ['hava bugün', '', 0],
    ['東京 天気', '東京', 0],
    ['東京の天気', '東京', 0],
  ])('%s → city %j, day +%i', (text, city, dayOffset) => {
    expect(parseInlineQuery(text, NOW)).toEqual({ city, dayOffset })
  })

  it('ignores text without a weather keyword', () => {
    expect(parseInlineQuery('ankara', NOW)).toBeNull()
    expect(parseInlineQuery('havana', NOW)).toBeNull()
    expect(parseInlineQuery('', NOW)).toBeNull()
    expect(parseInlineQuery('weatherford', NOW)).toBeNull()
  })

  it('ignores days outside the 7-day forecast', () => {
    expect(parseInlineQuery('hava dün', NOW)).toBeNull()
    expect(parseInlineQuery('weather 2026-12-24', NOW)).toBeNull()
  })
})

describe('parseToolQuery', () => {
  it('reads focus and unit tokens', () => {
    expect(parseToolQuery('@hourly ank')).toEqual({ text: 'ank', focus: 'hourly', units: null })
    expect(parseToolQuery('@daily @units:f')).toEqual({ text: '', focus: 'daily', units: 'f' })
    expect(parseToolQuery('@units:C')).toEqual({ text: '', focus: null, units: 'c' })
    expect(parseToolQuery('@units:kelvin x')).toEqual({ text: 'x', focus: null, units: null })
    expect(parseToolQuery('  paris ')).toEqual({ text: 'paris', focus: null, units: null })
  })
})
