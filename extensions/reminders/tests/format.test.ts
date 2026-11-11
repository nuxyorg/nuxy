/* cspell:disable */
import { describe, it, expect } from 'vitest'
import { describeRepeat, formatDue } from '../utils/format.ts'

const NOW = new Date(2026, 10, 10, 14, 0).getTime()
const t = (key: string, vars?: Record<string, string | number>) =>
  `${key}${vars ? JSON.stringify(vars) : ''}`

describe('formatDue', () => {
  it('shows only the time for today', () => {
    expect(formatDue(new Date(2026, 10, 10, 14, 52).getTime(), NOW, 'tr')).toBe('14:52')
  })

  it('uses a relative day word for tomorrow', () => {
    expect(formatDue(new Date(2026, 10, 11, 9, 0).getTime(), NOW, 'en')).toMatch(
      /^tomorrow .*9:00/i
    )
    expect(formatDue(new Date(2026, 10, 11, 9, 0).getTime(), NOW, 'tr')).toBe('yarın 09:00')
  })

  it('uses the weekday within a week and the date beyond', () => {
    expect(formatDue(new Date(2026, 10, 13, 9, 0).getTime(), NOW, 'en')).toMatch(/^Friday/)
    expect(formatDue(new Date(2026, 11, 24, 9, 0).getTime(), NOW, 'en')).toMatch(/Dec/)
  })
})

describe('describeRepeat', () => {
  it('describes each rule kind', () => {
    expect(describeRepeat({ every: 'day', at: '09:00' }, 'tr', t)).toBe(
      'repeat.day{"time":"09:00"}'
    )
    expect(describeRepeat({ every: 'weekday', at: '09:00' }, 'tr', t)).toBe(
      'repeat.weekday{"time":"09:00"}'
    )
    expect(describeRepeat({ every: 'week', day: 1, at: '10:00' }, 'tr', t)).toBe(
      'repeat.week{"day":"Pazartesi","time":"10:00"}'
    )
  })
})
