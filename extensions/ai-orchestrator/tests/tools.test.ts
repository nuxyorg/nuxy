/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import { TOOLS, buildQuery, normalizeExpression, normalizeUnit } from '../utils/tools.ts'

describe('TOOLS', () => {
  it('declares every routable tool once, in OpenAI function format', () => {
    const names = TOOLS.map((t) => t.function.name)
    expect(names).toEqual([
      'calculate',
      'convert',
      'weather',
      'world_time',
      'reminder',
      'calendar_event',
    ])
    for (const tool of TOOLS) {
      expect(tool.type).toBe('function')
      expect(tool.function.description.length).toBeGreaterThan(10)
      expect(tool.function.parameters.type).toBe('object')
    }
  })
})

describe('normalizeExpression', () => {
  it.each([
    ['8*84', '8*84'],
    ['8 × 84', '8*84'],
    ['1000 ÷ 8', '1000/8'],
    ['9876 − 1234', '9876-1234'],
    ['90*3,5', '90*3.5'],
    ['1250*18%', '1250*(18/100)'],
    ['18% * 1250', '(18/100)*1250'],
    ['2^10', '(2*2*2*2*2*2*2*2*2*2)'],
    ['2**3+1', '(2*2*2)+1'],
    ['(15 + 27) * 3 =', '(15+27)*3'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeExpression(input)).toBe(expected)
  })

  it.each(['', 'sqrt(144)', 'two plus two', '2^40', '2^0.5', '1,000,000*2', '+'])(
    'rejects %s',
    (input) => {
      expect(normalizeExpression(input)).toBeNull()
    }
  )
})

describe('normalizeUnit', () => {
  it.each([
    ['santigrat', 'c'],
    ['Celsius', 'c'],
    ['fahrenhayt', 'f'],
    ['kilo', 'kg'],
    ['mil', 'mi'],
    ['galon', 'gal'],
    ['saat', 'h'],
    ['dakika', 'min'],
    ['TL', 'try'],
    ['dolar', 'usd'],
    ['kilometers', 'kilometers'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeUnit(input)).toBe(expected)
  })
})

describe('buildQuery', () => {
  it('calculate: normalized expression', () => {
    expect(buildQuery('calculate', { expression: '8 × 84' })).toBe('8*84')
    expect(buildQuery('calculate', { expression: 'sqrt(2)' })).toBeNull()
    expect(buildQuery('calculate', {})).toBeNull()
  })

  it('convert: calculator unit grammar with English units', () => {
    expect(buildQuery('convert', { value: 75, from: 'fahrenhayt', to: 'santigrat' })).toBe(
      '75 f to c'
    )
    expect(buildQuery('convert', { value: '3,5', from: 'miles', to: 'km' })).toBe('3.5 miles to km')
    expect(buildQuery('convert', { value: 'many', from: 'mi', to: 'km' })).toBeNull()
    expect(buildQuery('convert', { value: 10, from: 'mi' })).toBeNull()
  })

  it('weather: keyword, place and a known day word', () => {
    expect(buildQuery('weather', { location: 'Ankara' })).toBe('hava Ankara')
    expect(buildQuery('weather', { location: 'Antalya', day: 'tomorrow' })).toBe(
      'hava Antalya yarın'
    )
    expect(buildQuery('weather', { location: 'Paris', day: 'tonight' })).toBe('hava Paris')
    expect(buildQuery('weather', { location: 'Paris', day: 'friday' })).toBe('hava Paris cuma')
    expect(buildQuery('weather', { location: 'Paris', day: 'someday' })).toBe('hava Paris')
    expect(buildQuery('weather', {})).toBe('hava')
  })

  it('weather: strips Turkish case suffixes from the place', () => {
    expect(buildQuery('weather', { location: "Antalya'da" })).toBe('hava Antalya')
  })

  it('weather: "outside" / "dışarısı" means the default location', () => {
    expect(buildQuery('weather', { location: 'outside' })).toBe('hava')
    expect(buildQuery('weather', { location: 'Dışarısı' })).toBe('hava')
  })

  it('world_time: clock, list or conversion', () => {
    expect(buildQuery('world_time', { city: 'Tokyo' })).toBe('saat Tokyo')
    expect(buildQuery('world_time', {})).toBe('saat')
    expect(buildQuery('world_time', { city: 'Tokyo', time: '15:00' })).toBe('15:00 → Tokyo')
    expect(buildQuery('world_time', { city: 'Tokyo', time: '3pm', from: 'Istanbul' })).toBe(
      '3pm Istanbul → Tokyo'
    )
  })

  it('reminder: hatırlat prefix, when, then text', () => {
    expect(buildQuery('reminder', { text: 'call mom', when: '6 PM' })).toBe(
      'hatırlat 6 PM call mom'
    )
    expect(buildQuery('reminder', { text: 'çay' })).toBeNull()
    expect(buildQuery('reminder', { when: '10dk' })).toBeNull()
  })

  it('calendar_event: when then title', () => {
    expect(buildQuery('calendar_event', { title: 'dişçi', when: 'yarın 14:00' })).toBe(
      'yarın 14:00 dişçi'
    )
    expect(buildQuery('calendar_event', { title: 'dişçi' })).toBeNull()
  })

  it('rejects unknown tools and non-object arguments', () => {
    expect(buildQuery('launch_rockets', { target: 'moon' })).toBeNull()
    expect(buildQuery('weather', 'Ankara')).toBeNull()
    expect(buildQuery('weather', null)).toBeNull()
  })

  it('collapses whitespace, drops quotes and caps the length', () => {
    expect(buildQuery('reminder', { text: '  "buy   milk" ', when: ' 10dk ' })).toBe(
      'hatırlat 10dk buy milk'
    )
    const long = 'x'.repeat(500)
    expect(
      buildQuery('calendar_event', { title: long, when: 'yarın' })!.length
    ).toBeLessThanOrEqual(200)
  })
})
