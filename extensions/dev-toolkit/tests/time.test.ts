// cspell:words önce saat
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { unixKind, dateKind, parseDate } from '../utils/kinds/time.ts'
import { formatLocal, relativeTime, rfc2822 } from '../utils/format.ts'
import { NOW, ctx, find, ids, value } from './helpers.ts'

let prevTz: string | undefined
beforeAll(() => {
  prevTz = process.env.TZ
  process.env.TZ = 'Europe/Istanbul'
})
afterAll(() => {
  if (prevTz === undefined) delete process.env.TZ
  else process.env.TZ = prevTz
})

describe('format helpers', () => {
  it('formats local time as YYYY-MM-DD HH:mm:ss', () => {
    expect(formatLocal(Date.UTC(2026, 10, 24, 7, 5, 9))).toBe('2026-11-24 10:05:09')
  })

  it('writes RFC 2822 with the local offset', () => {
    expect(rfc2822(Date.UTC(2026, 10, 24, 7, 5, 9))).toBe('Tue, 24 Nov 2026 10:05:09 +0300')
  })

  it('writes relative times in the locale', () => {
    expect(relativeTime(NOW - 3 * 3600_000, NOW, 'en')).toBe('3 hours ago')
    expect(relativeTime(NOW + 2 * 86400_000, NOW, 'en')).toBe('in 2 days')
    expect(relativeTime(NOW - 30_000, NOW, 'en')).toBe('30 seconds ago')
    expect(relativeTime(NOW - 400 * 86400_000, NOW, 'en')).toBe('1 year ago')
    expect(relativeTime(NOW - 3 * 3600_000, NOW, 'tr')).toBe('3 saat önce')
    expect(relativeTime(NOW - 3 * 3600_000, NOW, 'ja')).toBe('3 時間前')
  })
})

describe('unix kind', () => {
  it('scores 0.9 within 1970–2100 for seconds and milliseconds', () => {
    expect(unixKind.detect('1795469312')).toBe(0.9)
    expect(unixKind.detect('1795469312000')).toBe(0.9)
    expect(unixKind.detect('946684800')).toBe(0.9)
    expect(unixKind.detect('9999999999')).toBe(0)
    expect(unixKind.detect('12345678')).toBe(0)
    expect(unixKind.detect('12345678901')).toBe(0)
    expect(unixKind.detect('17954693x2')).toBe(0)
  })

  it('converts to local, UTC, ISO, RFC 2822, relative and day of week', async () => {
    expect(ids(unixKind, '1795469312')).toEqual([
      'summary',
      'local',
      'utc',
      'iso',
      'rfc2822',
      'relative',
      'weekday',
      'unixMs',
    ])
    expect(await value(unixKind, '1795469312', 'local')).toBe('2026-11-24 00:28:32')
    expect(await value(unixKind, '1795469312', 'utc')).toBe('2026-11-23 21:28:32 UTC')
    expect(await value(unixKind, '1795469312', 'iso')).toBe('2026-11-23T21:28:32.000Z')
    expect(await value(unixKind, '1795469312', 'rfc2822')).toBe('Tue, 24 Nov 2026 00:28:32 +0300')
    expect(await value(unixKind, '1795469312', 'relative')).toBe('13 hours ago')
    expect(await value(unixKind, '1795469312', 'weekday')).toBe('Tuesday')
    expect(await value(unixKind, '1795469312', 'unixMs')).toBe('1795469312000')
  })

  it('milliseconds offer seconds instead', async () => {
    expect(ids(unixKind, '1795469312123')).toContain('unixS')
    expect(await value(unixKind, '1795469312123', 'unixS')).toBe('1795469312')
  })

  it('the summary is the inline answer', async () => {
    const c = find(unixKind, '1795469312', 'summary')
    expect(c.inline).toBe(true)
    expect(await c.run()).toBe('2026-11-24 00:28:32 · 13 hours ago')
  })
})

describe('date kind', () => {
  it('parses ISO 8601, RFC 2822 and "YYYY-MM-DD HH:mm" (local)', () => {
    expect(parseDate('2026-11-24T10:15:00Z')).toBe(Date.UTC(2026, 10, 24, 10, 15))
    expect(parseDate('2026-11-24T10:15:00+03:00')).toBe(Date.UTC(2026, 10, 24, 7, 15))
    expect(parseDate('2026-11-24 10:15')).toBe(new Date(2026, 10, 24, 10, 15).getTime())
    expect(parseDate('2026-11-24')).toBe(new Date(2026, 10, 24).getTime())
    expect(parseDate('Tue, 24 Nov 2026 10:15:00 +0000')).toBe(Date.UTC(2026, 10, 24, 10, 15))
    expect(parseDate('2026-13-40')).toBeNull()
    expect(parseDate('yesterday')).toBeNull()
  })

  it('scores dates 0.9 and nothing else', () => {
    expect(dateKind.detect('2026-11-24T10:15:00Z')).toBe(0.9)
    expect(dateKind.detect('Tue, 24 Nov 2026 10:15:00 +0000')).toBe(0.9)
    expect(dateKind.detect('2026-11-24 10:15')).toBe(0.9)
    expect(dateKind.detect('2026-02-30')).toBe(0)
    expect(dateKind.detect('1795469312')).toBe(0)
  })

  it('converts to Unix s / ms, extra zones and relative', async () => {
    const c = ctx({
      settings: { ...ctx().settings, extraTimezones: ['UTC', 'Asia/Tokyo'] },
    })
    const input = '2026-11-24T10:15:00Z'
    expect(ids(dateKind, input, c)).toEqual([
      'summary',
      'unixS',
      'unixMs',
      'local',
      'iso',
      'zone:UTC',
      'zone:Asia/Tokyo',
      'relative',
      'weekday',
    ])
    expect(await value(dateKind, input, 'unixS', c)).toBe('1795515300')
    expect(await value(dateKind, input, 'unixMs', c)).toBe('1795515300000')
    expect(await value(dateKind, input, 'zone:Asia/Tokyo', c)).toBe('2026-11-24 19:15:00')
    expect(find(dateKind, input, 'zone:Asia/Tokyo', c).label).toBe('Asia/Tokyo')
    expect(await value(dateKind, input, 'relative', c)).toBe('in 15 minutes')
    expect(await value(dateKind, input, 'summary', c)).toBe('Unix 1795515300 · in 15 minutes')
  })
})
