/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import { AGENDA_HORIZON_DAYS, agendaRange, parseCalendarQuery } from '../utils/query.ts'
import { dayKey } from '../utils/grid.ts'

const NOW = new Date(2026, 10, 10, 10, 0) // Tue

describe('parseCalendarQuery', () => {
  it('defaults to the agenda view with no filters', () => {
    expect(parseCalendarQuery('', NOW)).toEqual({
      text: '',
      view: 'agenda',
      range: null,
      calendar: null,
      jump: null,
    })
  })

  it('reads range flags, @calendar and @view', () => {
    const q = parseCalendarQuery('@week @calendar:"Personal" @view:month gym', NOW)
    expect(q).toMatchObject({ text: 'gym', view: 'month', range: 'week', calendar: 'Personal' })
  })

  it('ignores unknown views and keeps unknown tokens as text', () => {
    const q = parseCalendarQuery('@view:year @foo', NOW)
    expect(q.view).toBe('agenda')
    expect(q.text).toBe('@foo')
  })

  it('turns a date expression into a jump and keeps the rest as text', () => {
    const q = parseCalendarQuery('dişçi 12 kasım', NOW)
    expect(dayKey(q.jump!)).toBe('2026-11-12')
    expect(q.text).toBe('dişçi')
  })

  it('understands next week / gelecek hafta / next month', () => {
    expect(dayKey(parseCalendarQuery('next week', NOW).jump!)).toBe('2026-11-16')
    expect(dayKey(parseCalendarQuery('gelecek hafta', NOW).jump!)).toBe('2026-11-16')
    expect(dayKey(parseCalendarQuery('haftaya', NOW).jump!)).toBe('2026-11-16')
    expect(dayKey(parseCalendarQuery('next month', NOW).jump!)).toBe('2026-12-01')
    expect(parseCalendarQuery('next week', NOW).text).toBe('')
  })

  it('does not treat bare durations as dates', () => {
    const q = parseCalendarQuery('1s', NOW)
    expect(q.jump).toBeNull()
    expect(q.text).toBe('1s')
  })
})

describe('agendaRange', () => {
  const range = (query: string) => {
    const r = agendaRange(parseCalendarQuery(query, NOW), NOW)
    return [dayKey(r.from), dayKey(r.to)]
  }

  it('spans the default horizon from today', () => {
    const r = agendaRange(parseCalendarQuery('', NOW), NOW)
    expect(dayKey(r.from)).toBe('2026-11-10')
    expect(Math.round((r.to.getTime() - r.from.getTime()) / 86_400_000)).toBe(AGENDA_HORIZON_DAYS)
  })

  it('narrows to today, a week or a month', () => {
    expect(range('@today')).toEqual(['2026-11-10', '2026-11-11'])
    expect(range('@week')).toEqual(['2026-11-10', '2026-11-17'])
    expect(range('@month')).toEqual(['2026-11-10', '2026-12-10'])
  })

  it('starts at a jumped-to date', () => {
    expect(range('@today 12 kasım')).toEqual(['2026-11-12', '2026-11-13'])
  })
})
