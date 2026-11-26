import { describe, it, expect } from 'vitest'
import { relativeDays } from '../utils/format.ts'

describe('relativeDays', () => {
  const now = new Date(2026, 10, 26, 15, 30)

  it('describes days further than ±1 relative to today', () => {
    expect(relativeDays(new Date(2026, 11, 1), now, 'en')).toBe('in 5 days')
    expect(relativeDays(new Date(2026, 10, 20), now, 'en')).toBe('6 days ago')
  })

  it('is empty for today, tomorrow and yesterday (the day label already says so)', () => {
    expect(relativeDays(new Date(2026, 10, 26), now, 'en')).toBe('')
    expect(relativeDays(new Date(2026, 10, 27), now, 'en')).toBe('')
    expect(relativeDays(new Date(2026, 10, 25), now, 'en')).toBe('')
  })

  it('counts calendar days across a DST change', () => {
    expect(relativeDays(new Date(2027, 2, 31), new Date(2027, 2, 20), 'en')).toBe('in 11 days')
  })
})
