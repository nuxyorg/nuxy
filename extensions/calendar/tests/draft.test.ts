/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import { DEFAULT_DURATION_MS, isAgendaKeyword, parseDraft } from '../utils/draft.ts'
import { dayLabel, formatDraftWhen, formatEventTime, formatTime } from '../utils/format.ts'

const NOW = new Date(2026, 10, 10, 10, 0) // Tue 10 Nov 2026 10:00
const LABELS = { today: 'Today', tomorrow: 'Tomorrow', yesterday: 'Yesterday', allDay: 'All day' }

describe('parseDraft', () => {
  it('reads "yarın 14:00 dişçi" as a one-hour event tomorrow', () => {
    const d = parseDraft('yarın 14:00 dişçi', NOW)!
    expect(d.title).toBe('dişçi')
    expect(new Date(d.start)).toEqual(new Date(2026, 10, 11, 14, 0))
    expect(d.end - d.start).toBe(DEFAULT_DURATION_MS)
    expect(d.allDay).toBe(false)
  })

  it('uses a trailing duration ("cuma 10:00 toplantı 1s")', () => {
    const d = parseDraft('cuma 10:00 toplantı 1s', NOW)!
    expect(d.title).toBe('toplantı')
    expect(new Date(d.start)).toEqual(new Date(2026, 10, 13, 10, 0))
    expect(d.end - d.start).toBe(3_600_000)
  })

  it('reads "meeting tomorrow 3pm 90dk" with a 90 minute duration', () => {
    const d = parseDraft('meeting tomorrow 3pm 90dk', NOW)!
    expect(d.title).toBe('meeting')
    expect(d.end - d.start).toBe(90 * 60_000)
  })

  it('makes date-only input an all-day event ("12 kasım doğum günü")', () => {
    const d = parseDraft('12 kasım doğum günü', NOW)!
    expect(d).toMatchObject({ title: 'doğum günü', allDay: true })
    expect(new Date(d.start)).toEqual(new Date(2026, 10, 12))
    expect(new Date(d.end)).toEqual(new Date(2026, 10, 13))
  })

  it('honours the default duration option', () => {
    const d = parseDraft('15:30 sync', NOW, { defaultDurationMs: 30 * 60_000 })!
    expect(d.end - d.start).toBe(30 * 60_000)
  })

  it('returns null without a date/time or without a title', () => {
    expect(parseDraft('dentist', NOW)).toBeNull()
    expect(parseDraft('yarın 14:00', NOW)).toBeNull()
    expect(parseDraft('10dk çay', NOW)).toBeNull()
    expect(parseDraft('', NOW)).toBeNull()
  })

  it('ignores past dates (yesterday)', () => {
    expect(parseDraft('dün 14:00 x', NOW)).toBeNull()
  })
})

describe('isAgendaKeyword', () => {
  it('matches the calendar keywords in tr/en/ja, case and diacritic-insensitive', () => {
    for (const k of [
      'takvim',
      'Bugün',
      'bugun',
      'today',
      'agenda',
      'calendar',
      'ajanda',
      'カレンダー',
      '今日',
    ])
      expect(isAgendaKeyword(k)).toBe(true)
    expect(isAgendaKeyword('today meeting')).toBe(false)
    expect(isAgendaKeyword('cal')).toBe(false)
  })
})

describe('format', () => {
  it('formats 24h times in Turkish', () => {
    expect(formatTime(new Date(2026, 10, 10, 15, 0).getTime(), 'tr')).toBe('15:00')
  })

  it('labels relative days', () => {
    expect(dayLabel(new Date(2026, 10, 10), NOW, 'en', LABELS)).toBe('Today')
    expect(dayLabel(new Date(2026, 10, 11), NOW, 'en', LABELS)).toBe('Tomorrow')
    expect(dayLabel(new Date(2026, 10, 9), NOW, 'en', LABELS)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 10, 13), NOW, 'en', LABELS)).toMatch(/Fri.*13.*Nov|Fri.*Nov.*13/)
  })

  it('formats an event time range and all-day events', () => {
    const start = new Date(2026, 10, 10, 15, 0).getTime()
    expect(
      formatEventTime({ startMs: start, endMs: start + 3_600_000, allDay: false }, 'tr', LABELS)
    ).toBe('15:00–16:00')
    expect(formatEventTime({ startMs: start, endMs: start, allDay: false }, 'tr', LABELS)).toBe(
      '15:00'
    )
    expect(
      formatEventTime(
        {
          startMs: new Date(2026, 10, 10).getTime(),
          endMs: new Date(2026, 10, 11).getTime(),
          allDay: true,
        },
        'tr',
        LABELS
      )
    ).toBe('All day')
  })

  it('describes a draft ("Tomorrow 14:00–15:00")', () => {
    const d = parseDraft('yarın 14:00 dişçi', NOW)!
    expect(formatDraftWhen(d, NOW, 'tr', LABELS)).toBe('Tomorrow 14:00–15:00')
    const allDay = parseDraft('12 kasım doğum günü', NOW)!
    expect(formatDraftWhen(allDay, NOW, 'en', LABELS)).toMatch(/Nov.*All day$/)
  })
})

describe('describeRrule / safeColor', () => {
  it('describes simple rules and passes unknown ones through', async () => {
    const { describeRrule } = await import('../utils/format.ts')
    const label = (f: string, n: number) => `${f}/${n}`
    expect(describeRrule('FREQ=WEEKLY;COUNT=3', label)).toBe('weekly/1')
    expect(describeRrule('FREQ=MONTHLY;INTERVAL=2', label)).toBe('monthly/2')
    expect(describeRrule('FREQ=SECONDLY', label)).toBe('FREQ=SECONDLY')
    expect(describeRrule(null, label)).toBeNull()
  })

  it('accepts only hex colours', async () => {
    const { safeColor } = await import('../utils/format.ts')
    expect(safeColor('#62a0ea')).toBe('#62a0ea')
    expect(safeColor('red;background:url(x)')).toBeNull()
    expect(safeColor(null)).toBeNull()
  })
})

describe('parseDraft: vague day-part words', () => {
  it('does not offer an event for a bare day-part word ("gece ışığı")', () => {
    expect(parseDraft('gece ışığı', NOW)).toBeNull()
  })
  it('accepts a day-part combined with a day', () => {
    expect(parseDraft('yarın akşam sinema', NOW)?.title).toBe('sinema')
  })
})
