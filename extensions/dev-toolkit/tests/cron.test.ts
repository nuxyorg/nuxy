import { describe, it, expect } from 'vitest'
import { cronKind, parseCron, nextRuns } from '../utils/kinds/cron.ts'
import { ctx, find, ids, inZone, value } from './helpers.ts'

describe('parseCron', () => {
  it('parses 5 fields, names, ranges, steps and lists', () => {
    const c = parseCron('*/15 9-17 * * MON-FRI')!
    expect(c.minute.values).toEqual([0, 15, 30, 45])
    expect(c.hour.values).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17])
    expect(c.dow.values).toEqual([1, 2, 3, 4, 5])
    expect(c.dom.any).toBe(true)
    expect(c.second).toBeNull()
  })

  it('reads a 6-field line as seconds first, and 7 as Sunday', () => {
    const c = parseCron('30 0 */5 * * *')!
    expect(c.second?.values).toEqual([30])
    expect(c.hour.values).toEqual([0, 5, 10, 15, 20])
    expect(parseCron('0 0 * * 7')!.dow.values).toEqual([0])
  })

  it('expands macros', () => {
    expect(parseCron('@daily')!.source).toBe('0 0 * * *')
    expect(parseCron('@hourly')!.source).toBe('0 * * * *')
    expect(parseCron('@weekly')!.source).toBe('0 0 * * 0')
    expect(parseCron('@reboot')!.reboot).toBe(true)
  })

  it.each([
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * * 13 *',
    '* * * * 8',
    '* * *',
    'a b c d e',
    '*/0 * * * *',
    '5-1 * * * *',
  ])('rejects %s', (line) => {
    expect(parseCron(line)).toBeNull()
  })
})

describe('cron kind', () => {
  it('scores macros 0.95, cron syntax 0.9, plain digit lists 0.6', () => {
    expect(cronKind.detect('@daily')).toBe(0.95)
    expect(cronKind.detect('*/15 9-17 * * 1-5')).toBe(0.9)
    expect(cronKind.detect('1 2 3 4 5')).toBe(0.6)
    expect(cronKind.detect('hello there my old friend')).toBe(0)
  })

  it('explains in plain language (the inline answer)', async () => {
    expect(find(cronKind, '0 3 * * 1', 'explain').inline).toBe(true)
    expect(await value(cronKind, '*/15 9-17 * * 1-5', 'explain')).toBe(
      'Every 15 minutes, 09:00–17:59, Monday to Friday'
    )
    expect(await value(cronKind, '0 3 * * 1', 'explain')).toBe('At 03:00 on Monday')
    expect(await value(cronKind, '@daily', 'explain')).toBe('At 00:00')
    expect(await value(cronKind, '* * * * *', 'explain')).toBe('Every minute')
    expect(await value(cronKind, '5 * * * *', 'explain')).toBe('At minute 5 past every hour')
    expect(await value(cronKind, '0 9 1,15 * *', 'explain')).toBe(
      'At 09:00, on day 1, 15 of the month'
    )
    expect(await value(cronKind, '0 0 1 * 1', 'explain')).toBe(
      'At 00:00, on day 1 of the month or on Monday'
    )
    expect(await value(cronKind, '0 12 * 1,7 *', 'explain')).toBe('At 12:00, in January, July')
    expect(await value(cronKind, '0 8,20 * * 0,6', 'explain')).toBe(
      'At 08:00, 20:00 on Sunday, Saturday'
    )
    expect(await value(cronKind, '@reboot', 'explain')).toBe('At startup')
  })

  it('lists the next 5 runs in local time', async () => {
    await inZone('UTC', async () => {
      const c = ctx({ now: Date.UTC(2026, 10, 24, 10, 7) }) // Tuesday
      expect(await value(cronKind, '0 3 * * 1', 'next', c)).toBe(
        [
          'Mon 2026-11-30 03:00',
          'Mon 2026-12-07 03:00',
          'Mon 2026-12-14 03:00',
          'Mon 2026-12-21 03:00',
          'Mon 2026-12-28 03:00',
        ].join('\n')
      )
      expect(nextRuns(parseCron('*/15 * * * *')!, c.now, 2)).toEqual([
        Date.UTC(2026, 10, 24, 10, 15),
        Date.UTC(2026, 10, 24, 10, 30),
      ])
    })
  })

  it('runs on either day field when both are set, with a warning', async () => {
    await inZone('UTC', async () => {
      const c = ctx({ now: Date.UTC(2026, 10, 24, 10) })
      const runs = nextRuns(parseCron('0 0 1 * 1')!, c.now, 3)
      expect(runs).toEqual([Date.UTC(2026, 10, 30), Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 7)])
      expect(find(cronKind, '0 0 1 * 1', 'either', c).tone).toBe('warning')
    })
  })

  it('0 0 31 2 * never runs', async () => {
    expect(nextRuns(parseCron('0 0 31 2 *')!, Date.UTC(2026, 0, 1), 5)).toEqual([])
    expect(ids(cronKind, '0 0 31 2 *')).toContain('never')
    expect(find(cronKind, '0 0 31 2 *', 'never').tone).toBe('error')
    expect(ids(cronKind, '0 0 31 2 *')).not.toContain('next')
  })

  it('29 February runs only in leap years', () => {
    const runs = nextRuns(parseCron('0 0 29 2 *')!, Date.UTC(2026, 0, 1), 2)
    expect(runs.map((r) => new Date(r).getFullYear())).toEqual([2028, 2032])
  })

  it('skips a time that does not exist when clocks go forward (DST)', async () => {
    await inZone('Europe/Berlin', () => {
      const from = new Date(2026, 2, 28, 12).getTime() // the day before the change
      const runs = nextRuns(parseCron('30 2 * * *')!, from, 3).map((r) => new Date(r))
      expect(runs.map((d) => d.getDate())).toEqual([30, 31, 1])
      expect(runs.every((d) => d.getHours() === 2 && d.getMinutes() === 30)).toBe(true)
    })
  })

  it('runs once on the repeated hour when clocks go back (DST)', async () => {
    await inZone('Europe/Berlin', () => {
      const from = new Date(2026, 9, 24, 12).getTime()
      const runs = nextRuns(parseCron('30 2 * * *')!, from, 3).map((r) => new Date(r))
      expect(runs.map((d) => d.getDate())).toEqual([25, 26, 27])
      expect(new Set(runs.map((d) => d.getTime())).size).toBe(3)
    })
  })

  it('breaks the line down field by field', async () => {
    expect(await value(cronKind, '*/15 9-17 * * 1-5', 'fields')).toBe(
      [
        'Minute: */15 → 0, 15, 30, 45',
        'Hour: 9-17 → 9, 10, 11, 12, 13, 14, 15, 16, 17',
        'Day of month: *',
        'Month: *',
        'Day of week: 1-5 → Monday, Tuesday, Wednesday, Thursday, Friday',
      ].join('\n')
    )
  })
})
