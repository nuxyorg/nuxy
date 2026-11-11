/* cspell:disable */
import { describe, it, expect } from 'vitest'
import type { Reminder } from '../types.ts'
import { applyToken, filterReminders, hasToken, parseQuery, removeToken } from '../utils/query.ts'

const NOW = new Date(2026, 10, 10, 14, 0).getTime()
const H = 3_600_000

function r(id: string, over: Partial<Reminder> = {}): Reminder {
  return { id, text: id, dueAt: NOW + H, createdAt: NOW - H, ...over }
}

const LIST: Reminder[] = [
  r('tea', { dueAt: NOW + 10 * 60_000, createdAt: NOW - 3 * H }),
  r('bill', { dueAt: NOW + 30 * H, createdAt: NOW - 2 * H }),
  r('old', { dueAt: NOW - 2 * H, firedAt: NOW - 2 * H, createdAt: NOW - 5 * H }),
  r('late', { dueAt: NOW - 30 * H, firedAt: NOW - H, missed: true, createdAt: NOW - 40 * H }),
  r('çay molası', { dueAt: NOW + 2 * H, createdAt: NOW }),
]

const ids = (q: string) => filterReminders(LIST, parseQuery(q), NOW).map((x) => x.id)

describe('reminder query', () => {
  it('parses tokens and free text', () => {
    expect(parseQuery('@done @sort:created tea')).toEqual({
      text: 'tea',
      states: ['done'],
      today: false,
      sort: 'created',
    })
  })

  it('shows active reminders sorted by time remaining by default', () => {
    expect(ids('')).toEqual(['tea', 'çay molası', 'bill'])
  })

  it('filters @done, @missed and @all', () => {
    expect(ids('@done')).toEqual(['late', 'old'])
    expect(ids('@missed')).toEqual(['late'])
    expect(ids('@all')).toEqual(['tea', 'çay molası', 'bill', 'late', 'old'])
    expect(ids('@active @done')).toEqual(['tea', 'çay molası', 'bill', 'late', 'old'])
  })

  it('filters @today and free text (diacritic-insensitive)', () => {
    expect(ids('@today')).toEqual(['tea', 'çay molası'])
    expect(ids('cay')).toEqual(['çay molası'])
  })

  it('sorts by creation time', () => {
    expect(ids('@all @sort:created')).toEqual(['çay molası', 'bill', 'tea', 'old', 'late'])
  })

  it('toggles and clears tokens', () => {
    expect(applyToken('tea', '@done')).toBe('@done tea')
    expect(applyToken('@done tea', '@done')).toBe('tea')
    expect(hasToken('@sort:due', '@sort:due')).toBe(true)
    expect(removeToken('@done @sort:due tea', 'all')).toBe('tea')
  })
})
