/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import {
  eventsOnDay,
  eventsByDay,
  upcomingEvents,
  filterByText,
  groupByDay,
  nextEvent,
  normalizeEvents,
  parseEdsTime,
  todayEvents,
} from '../utils/events.ts'
import type { CalendarSource, RawEvent } from '../types.ts'

const SOURCES: CalendarSource[] = [
  { uid: 'system-calendar', name: 'Personal', color: '#62a0ea', readonly: false, backend: 'local' },
  { uid: 'birthdays', name: 'Birthdays', color: '#ffbe6f', readonly: true, backend: 'contacts' },
]

function raw(overrides: Partial<RawEvent>): RawEvent {
  return {
    uid: 'u1',
    rid: null,
    source: 'system-calendar',
    summary: 'Meeting',
    location: '',
    description: '',
    start: '2026-11-10T12:00:00Z',
    end: '2026-11-10T13:00:00Z',
    allDay: false,
    recurring: false,
    rrule: null,
    attendees: [],
    organizer: null,
    alarms: [],
    ...overrides,
  }
}

describe('parseEdsTime', () => {
  it('parses UTC timestamps', () => {
    expect(parseEdsTime('2026-11-10T12:00:00Z')).toBe(Date.UTC(2026, 10, 10, 12))
  })

  it('reads all-day dates as local midnight (no time zone shift)', () => {
    expect(parseEdsTime('2026-11-12')).toBe(new Date(2026, 10, 12).getTime())
  })
})

describe('normalizeEvents', () => {
  it('adds calendar info, keys and sorts by start', () => {
    const events = normalizeEvents(
      [
        raw({ uid: 'b', start: '2026-11-11T09:00:00Z', end: '2026-11-11T10:00:00Z' }),
        raw({
          uid: 'a',
          source: 'birthdays',
          start: '2026-11-10',
          end: '2026-11-11',
          allDay: true,
        }),
      ],
      SOURCES
    )
    expect(events.map((e) => e.uid)).toEqual(['a', 'b'])
    expect(events[0]).toMatchObject({
      key: 'birthdays|a|',
      calendarName: 'Birthdays',
      color: '#ffbe6f',
      readonly: true,
    })
    expect(events[1].calendarName).toBe('Personal')
  })

  it('keys recurring instances by recurrence id and drops duplicates', () => {
    const events = normalizeEvents(
      [
        raw({ rid: '20261110T120000Z', recurring: true }),
        raw({ rid: '20261110T120000Z', recurring: true }),
        raw({
          rid: '20261117T120000Z',
          recurring: true,
          start: '2026-11-17T12:00:00Z',
          end: '2026-11-17T13:00:00Z',
        }),
      ],
      SOURCES
    )
    expect(events.map((e) => e.key)).toEqual([
      'system-calendar|u1|20261110T120000Z',
      'system-calendar|u1|20261117T120000Z',
    ])
  })

  it('treats unknown sources as read-only with the uid as name', () => {
    const [e] = normalizeEvents([raw({ source: 'gone' })], SOURCES)
    expect(e).toMatchObject({ calendarName: 'gone', readonly: true, color: null })
  })

  it('keeps zero-length or inverted ranges sane', () => {
    const [e] = normalizeEvents([raw({ end: '2026-11-10T11:00:00Z' })], SOURCES)
    expect(e.endMs).toBe(e.startMs)
  })
})

describe('day helpers', () => {
  const events = normalizeEvents(
    [
      raw({ uid: 'm', start: '2026-11-10T07:00:00Z', end: '2026-11-10T08:00:00Z' }),
      raw({ uid: 'n', start: '2026-11-10T20:00:00Z', end: '2026-11-10T21:00:00Z' }),
      raw({ uid: 'trip', start: '2026-11-11', end: '2026-11-14', allDay: true }),
      raw({ uid: 'later', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z' }),
    ],
    SOURCES
  )

  it('eventsOnDay includes multi-day all-day events on every covered day', () => {
    expect(eventsOnDay(events, new Date(2026, 10, 12)).map((e) => e.uid)).toEqual(['trip'])
    expect(eventsOnDay(events, new Date(2026, 10, 14)).map((e) => e.uid)).toEqual([])
  })

  it('eventsByDay marks every covered day', () => {
    const map = eventsByDay(events, new Date(2026, 10, 1), new Date(2026, 11, 1))
    for (const k of ['2026-11-11', '2026-11-12', '2026-11-13']) expect(map.has(k)).toBe(true)
    expect(map.has('2026-11-14')).toBe(false)
  })

  it('groupByDay groups by start day, clamping earlier starts to the range start', () => {
    const groups = groupByDay(events, new Date(2026, 10, 12))
    expect(groups.map((g) => g.day)).toEqual(['2026-11-12', '2026-11-20'])
    expect(groups[0].events.map((e) => e.uid)).toEqual(['trip'])
  })

  it('todayEvents lists events overlapping today', () => {
    const now = new Date(2026, 10, 10, 9)
    expect(todayEvents(events, now).map((e) => e.uid)).toEqual(
      eventsOnDay(events, now).map((e) => e.uid)
    )
  })

  it('nextEvent finds the next timed event that has not started', () => {
    const now = new Date(Date.UTC(2026, 10, 10, 9))
    expect(nextEvent(events, now)?.uid).toBe('n')
    expect(nextEvent(events, new Date(Date.UTC(2026, 10, 10, 9)), 60_000)).toBeNull()
  })
})

describe('filterByText', () => {
  const events = normalizeEvents(
    [
      raw({ uid: '1', summary: 'Dişçi randevusu', location: 'Kadıköy' }),
      raw({ uid: '2', summary: 'Gym', description: 'leg day' }),
    ],
    SOURCES
  )

  it('matches title, location and description, diacritic-insensitive', () => {
    expect(filterByText(events, 'disci').map((e) => e.uid)).toEqual(['1'])
    expect(filterByText(events, 'KADIKOY').map((e) => e.uid)).toEqual(['1'])
    expect(filterByText(events, 'leg').map((e) => e.uid)).toEqual(['2'])
  })

  it('requires every word and passes everything for blank text', () => {
    expect(filterByText(events, 'gym leg').map((e) => e.uid)).toEqual(['2'])
    expect(filterByText(events, 'gym kadikoy')).toEqual([])
    expect(filterByText(events, '  ')).toHaveLength(2)
  })
})

describe('eventsByDay', () => {
  const events = normalizeEvents(
    [
      raw({ uid: 'a', start: '2026-11-10T09:00:00', end: '2026-11-10T10:00:00' }),
      raw({ uid: 'b', start: '2026-11-10', end: '2026-11-13', allDay: true }),
      raw({ uid: 'c', start: '2026-12-02T09:00:00', end: '2026-12-02T10:00:00' }),
    ],
    SOURCES
  )

  it('lists each event under every day it covers inside the range', () => {
    const map = eventsByDay(events, new Date(2026, 10, 1), new Date(2026, 11, 1))
    expect(map.get('2026-11-10')?.map((e) => e.uid)).toEqual(['b', 'a'])
    expect(map.get('2026-11-11')?.map((e) => e.uid)).toEqual(['b'])
    expect(map.get('2026-11-12')?.map((e) => e.uid)).toEqual(['b'])
    expect(map.has('2026-11-13')).toBe(false)
    expect(map.has('2026-12-02')).toBe(false)
  })

  it('puts all-day events before timed ones', () => {
    const map = eventsByDay(events, new Date(2026, 10, 10), new Date(2026, 10, 11))
    expect(map.get('2026-11-10')?.[0].allDay).toBe(true)
  })
})

describe('upcomingEvents', () => {
  const events = normalizeEvents(
    [
      raw({ uid: 'past', start: '2026-11-09T09:00:00', end: '2026-11-09T10:00:00' }),
      raw({ uid: 'same', start: '2026-11-10T09:00:00', end: '2026-11-10T10:00:00' }),
      raw({ uid: 'n1', start: '2026-11-12T09:00:00', end: '2026-11-12T10:00:00' }),
      raw({ uid: 'n2', start: '2026-11-20T09:00:00', end: '2026-11-20T10:00:00' }),
      raw({ uid: 'far', start: '2027-02-01T09:00:00', end: '2027-02-01T10:00:00' }),
    ],
    SOURCES
  )

  it('returns events starting after the given day, within the horizon, capped', () => {
    expect(upcomingEvents(events, new Date(2026, 10, 10), 5, 30).map((e) => e.uid)).toEqual([
      'n1',
      'n2',
    ])
    expect(upcomingEvents(events, new Date(2026, 10, 10), 1, 30).map((e) => e.uid)).toEqual(['n1'])
  })
})
