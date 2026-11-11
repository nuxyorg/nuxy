/* cspell:disable */
import { describe, it, expect } from 'vitest'
import { nextOccurrence, parseReminderInput, parseWhen } from '../utils/parse.ts'

// Tuesday 2026-11-10 14:42 local time.
const NOW = new Date(2026, 10, 10, 14, 42).getTime()
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime()

describe('parseReminderInput', () => {
  it('parses a Turkish duration with a label', () => {
    expect(parseReminderInput('10dk çay', NOW)).toEqual({
      text: 'çay',
      dueAt: NOW + 10 * 60_000,
      keyword: false,
    })
  })

  it('strips the hatırlat keyword', () => {
    expect(parseReminderInput('hatırlat 15:30 toplantı', NOW)).toEqual({
      text: 'toplantı',
      dueAt: at(10, 15, 30),
      keyword: true,
    })
  })

  it("parses yarın 9'da", () => {
    const r = parseReminderInput("yarın 9'da faturayı öde", NOW)
    expect(r).toMatchObject({ text: 'faturayı öde', dueAt: at(11, 9) })
  })

  it('parses English durations and "remind me to"', () => {
    expect(parseReminderInput('in 2h stretch', NOW)).toMatchObject({
      text: 'stretch',
      dueAt: NOW + 2 * 3_600_000,
    })
    expect(parseReminderInput('remind me to call mom in 30 min', NOW)).toEqual({
      text: 'call mom',
      dueAt: NOW + 30 * 60_000,
      keyword: true,
    })
  })

  it('ignores bare numbers and plain words', () => {
    expect(parseReminderInput('10', NOW)).toBeNull()
    expect(parseReminderInput('2026', NOW)).toBeNull()
    expect(parseReminderInput('firefox', NOW)).toBeNull()
    expect(parseReminderInput('', NOW)).toBeNull()
    expect(parseReminderInput('hatırlat', NOW)).toBeNull()
  })

  it('needs a label or keyword for a date-only match', () => {
    expect(parseReminderInput('mon', NOW)).toBeNull()
    expect(parseReminderInput('hatırlat yarın ödev', NOW)).toMatchObject({
      text: 'ödev',
      dueAt: at(11, 9),
      keyword: true,
    })
  })

  it('rejects times in the past', () => {
    expect(parseReminderInput('dün 9:00 x', NOW)).toBeNull()
  })

  it('parses daily repeats', () => {
    expect(parseReminderInput('her gün 9:00 su iç', NOW)).toEqual({
      text: 'su iç',
      dueAt: at(11, 9),
      repeat: { every: 'day', at: '09:00' },
      keyword: false,
    })
    expect(parseReminderInput("her akşam 7'de ilaç", NOW)).toMatchObject({
      text: 'ilaç',
      dueAt: at(10, 19),
      repeat: { every: 'day', at: '19:00' },
    })
    expect(parseReminderInput('daily 8am vitamins', NOW)).toMatchObject({
      text: 'vitamins',
      repeat: { every: 'day', at: '08:00' },
    })
  })

  it('parses weekly and weekday repeats', () => {
    expect(parseReminderInput('every monday 10:00 standup', NOW)).toEqual({
      text: 'standup',
      dueAt: at(16, 10),
      repeat: { every: 'week', day: 1, at: '10:00' },
      keyword: false,
    })
    expect(parseReminderInput('every weekday 9am standup', NOW)).toMatchObject({
      dueAt: at(11, 9),
      repeat: { every: 'weekday', at: '09:00' },
    })
    expect(parseReminderInput('her cuma rapor', NOW)).toMatchObject({
      text: 'rapor',
      dueAt: at(13, 9),
      repeat: { every: 'week', day: 5, at: '09:00' },
    })
    expect(parseReminderInput('hafta içi her gün 8:30 mail', NOW)).toMatchObject({
      text: 'mail',
      repeat: { every: 'weekday', at: '08:30' },
    })
  })
})

describe('parseWhen', () => {
  it('parses time-only input', () => {
    expect(parseWhen('yarın 09:00', NOW)).toEqual({ dueAt: at(11, 9) })
    expect(parseWhen('2026-11-12 09:00', NOW)).toEqual({ dueAt: at(12, 9) })
    expect(parseWhen('10dk', NOW)).toEqual({ dueAt: NOW + 600_000 })
  })

  it('parses repeat rules', () => {
    expect(parseWhen('her gün 8:00', NOW)).toEqual({
      dueAt: at(11, 8),
      repeat: { every: 'day', at: '08:00' },
    })
  })

  it('returns null for unparseable or past input', () => {
    expect(parseWhen('xyz', NOW)).toBeNull()
    expect(parseWhen('', NOW)).toBeNull()
    expect(parseWhen('dün 10:00', NOW)).toBeNull()
  })
})

describe('nextOccurrence', () => {
  it('finds the next daily time', () => {
    expect(nextOccurrence({ every: 'day', at: '15:00' }, NOW)).toBe(at(10, 15))
    expect(nextOccurrence({ every: 'day', at: '09:00' }, NOW)).toBe(at(11, 9))
  })

  it('skips weekends for weekday rules', () => {
    const friday = at(13, 10)
    expect(nextOccurrence({ every: 'weekday', at: '09:00' }, friday)).toBe(at(16, 9))
  })

  it('finds the next weekly day', () => {
    expect(nextOccurrence({ every: 'week', day: 2, at: '14:42' }, NOW)).toBe(at(17, 14, 42))
    expect(nextOccurrence({ every: 'week', day: 2, at: '18:00' }, NOW)).toBe(at(10, 18))
  })
})

describe('form round trips', () => {
  it('reads back formatted values', async () => {
    const { formatWhenInput, formatRepeatInput } = await import('../utils/parse.ts')
    expect(parseWhen(formatWhenInput(at(12, 9, 5)), NOW)).toEqual({ dueAt: at(12, 9, 5) })
    for (const rule of [
      { every: 'day', at: '07:30' },
      { every: 'weekday', at: '09:00' },
      { every: 'week', day: 4, at: '18:15' },
    ] as const) {
      expect(parseWhen(formatRepeatInput(rule), NOW)?.repeat).toEqual(rule)
    }
  })
})

describe('parseReminderInput: vague day-part words', () => {
  it('ignores a bare day-part word without a trigger ("gece ışığı" is a setting)', () => {
    expect(parseReminderInput('gece ışığı', NOW)).toBeNull()
    expect(parseReminderInput('akşam yemeği', NOW)).toBeNull()
  })
  it('accepts it with an explicit trigger word', () => {
    expect(parseReminderInput('hatırlat akşam çöpü çıkar', NOW)?.text).toBe('çöpü çıkar')
  })
  it('still accepts a day-part with an hour', () => {
    expect(parseReminderInput('akşam 7 çöp', NOW)?.text).toBe('çöp')
  })
})
