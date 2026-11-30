import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  appendLivePoint,
  downsampleHistory,
  historyBucketMs,
  historyCacheKey,
  historyRangeMs,
  isEnergySensor,
  isHistoryCacheFresh,
  parseHistoryResponse,
  qualifiesForHistory,
  type HistoryPoint,
  type HistorySeries,
} from '../utils/history.ts'
import type { HaEntity } from '../types.ts'

function sensor(overrides: Partial<HaEntity> = {}): HaEntity {
  return {
    entityId: 'sensor.temp',
    domain: 'sensor',
    name: 'Temp',
    state: '22',
    unit: '°C',
    attributes: { state_class: 'measurement', unit_of_measurement: '°C' },
    ...overrides,
  }
}

describe('qualifiesForHistory', () => {
  it('accepts measurement sensors with numeric units', () => {
    expect(qualifiesForHistory(sensor())).toBe(true)
    expect(
      qualifiesForHistory(
        sensor({ attributes: { state_class: 'total_increasing', unit_of_measurement: 'kWh' } })
      )
    ).toBe(true)
    expect(qualifiesForHistory(sensor({ domain: 'light', attributes: {} }))).toBe(false)
    expect(
      qualifiesForHistory(sensor({ attributes: { state_class: 'measurement' }, unit: undefined }))
    ).toBe(false)
  })
})

describe('parseHistoryResponse', () => {
  it('parses HA history rows and treats non-numeric as gaps', () => {
    const raw = [
      [
        { s: '20', lu: 1000 },
        { s: 'unavailable', lu: 2000 },
        { s: '22.5', lu: 3000 },
        { s: 'unknown', lu: 4000 },
      ],
    ]
    expect(parseHistoryResponse(raw, 'sensor.temp')).toEqual([
      { t: 1000_000, v: 20 },
      { t: 2000_000, v: null },
      { t: 3000_000, v: 22.5 },
      { t: 4000_000, v: null },
    ])
  })
})

describe('history ranges', () => {
  it('maps 24h / 7d / 30d to windows and bucket sizes', () => {
    expect(historyRangeMs('24h')).toBe(24 * 3600_000)
    expect(historyRangeMs('7d')).toBe(7 * 24 * 3600_000)
    expect(historyRangeMs('30d')).toBe(30 * 24 * 3600_000)
    expect(historyBucketMs('24h')).toBe(15 * 60_000)
    expect(historyBucketMs('7d')).toBe(60 * 60_000)
    expect(historyBucketMs('30d')).toBe(6 * 60 * 60_000)
    expect(
      isEnergySensor(
        sensor({ attributes: { state_class: 'total_increasing', unit_of_measurement: 'kWh' } })
      )
    ).toBe(true)
    expect(isEnergySensor(sensor())).toBe(false)
  })

  it('downsamples 7d with hourly buckets', () => {
    const start = 0
    const end = 7 * 24 * 3600_000
    const points: HistoryPoint[] = []
    for (let t = start; t < end; t += 15 * 60_000) points.push({ t, v: 1 })
    const down = downsampleHistory(points, start, end, historyBucketMs('7d'))
    expect(down.length).toBeLessThanOrEqual(96)
    expect(down.length).toBeGreaterThan(20)
  })
})

describe('downsampleHistory', () => {
  it('buckets to ≤96 points and preserves min/max mean', () => {
    const start = 0
    const points: HistoryPoint[] = []
    for (let i = 0; i < 288; i++) {
      points.push({ t: start + i * 5 * 60_000, v: i % 2 === 0 ? 10 : 20 })
    }
    const down = downsampleHistory(points, start, start + 24 * 3600_000)
    expect(down.length).toBeLessThanOrEqual(96)
    expect(down.some((p) => p.min === 10)).toBe(true)
    expect(down.some((p) => p.max === 20)).toBe(true)
    expect(down.every((p) => p.v == null || (p.v >= 10 && p.v <= 20))).toBe(true)
  })

  it('keeps gaps as nulls instead of zeros', () => {
    const points: HistoryPoint[] = [
      { t: 0, v: 5 },
      { t: 15 * 60_000, v: null },
      { t: 30 * 60_000, v: 7 },
    ]
    const down = downsampleHistory(points, 0, 45 * 60_000)
    expect(down.some((p) => p.v == null)).toBe(true)
    expect(down.every((p) => p.v !== 0)).toBe(true)
  })
})

describe('appendLivePoint / cache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('appends and trims points older than 24 h', () => {
    const series: HistorySeries = {
      entityId: 'sensor.temp',
      fetchedAt: Date.now(),
      points: [{ t: Date.now() - 25 * 3600_000, v: 1 }],
    }
    const next = appendLivePoint(series, 21.5, Date.now())
    expect(next.points.every((p) => p.t >= Date.now() - 24 * 3600_000)).toBe(true)
    expect(next.points.at(-1)).toEqual({ t: Date.now(), v: 21.5 })
  })

  it('reports cache freshness for 5 minutes', () => {
    const key = historyCacheKey(['sensor.a', 'sensor.b'], Date.now() - 24 * 3600_000)
    expect(key).toContain('sensor.a')
    expect(isHistoryCacheFresh(Date.now() - 4 * 60_000, Date.now())).toBe(true)
    expect(isHistoryCacheFresh(Date.now() - 6 * 60_000, Date.now())).toBe(false)
  })
})
