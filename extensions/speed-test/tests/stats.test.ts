import { describe, it, expect } from 'vitest'
import {
  ThroughputMeter,
  jitter,
  mbps,
  median,
  nextRequestBytes,
  serverFromHeaders,
  serverTimeMs,
} from '../utils/stats.ts'

describe('median', () => {
  it('takes the middle value, or the mean of the two middle ones', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
  it('is null for no samples', () => {
    expect(median([])).toBeNull()
  })
})

describe('jitter', () => {
  it('is the mean absolute change between consecutive samples', () => {
    expect(jitter([10, 12, 9, 9])).toBeCloseTo((2 + 3 + 0) / 3)
  })
  it('needs two samples', () => {
    expect(jitter([10])).toBeNull()
    expect(jitter([])).toBeNull()
  })
})

describe('mbps', () => {
  it('converts bytes over milliseconds to megabits per second', () => {
    expect(mbps(1_250_000, 1000)).toBe(10)
    expect(mbps(125_000, 100)).toBe(10)
  })
  it('is null without elapsed time', () => {
    expect(mbps(1000, 0)).toBeNull()
  })
})

describe('serverTimeMs', () => {
  it('takes the longest server-side duration, ignoring the cfL4 connection entry', () => {
    const h = 'cfSpeedEdge;dur=2, cfSpeedWorker;dur=16'
    expect(serverTimeMs(h)).toBe(16)
    expect(serverTimeMs('cfL4;desc="?proto=TCP&rtt=3585", cfRequestDuration;dur=4.5')).toBe(4.5)
  })
  it('is 0 when absent or unreadable', () => {
    expect(serverTimeMs(null)).toBe(0)
    expect(serverTimeMs('garbage')).toBe(0)
  })
})

describe('serverFromHeaders', () => {
  it('reads the cf-meta headers', () => {
    const h = new Headers({
      'cf-meta-colo': 'IST',
      'cf-meta-city': 'Istanbul',
      'cf-meta-country': 'TR',
    })
    expect(serverFromHeaders(h)).toEqual({ colo: 'IST', city: 'Istanbul', country: 'TR' })
  })
  it('falls back to the CF-RAY suffix for the location', () => {
    const h = new Headers({ 'cf-ray': 'a5f343a46c4d3d74-FRA' })
    expect(serverFromHeaders(h)).toEqual({ colo: 'FRA', city: null, country: null })
  })
  it('is null when nothing identifies the server', () => {
    expect(serverFromHeaders(new Headers())).toBeNull()
  })
})

describe('nextRequestBytes', () => {
  it('doubles a request that finished well under the target time', () => {
    expect(nextRequestBytes(100_000, 100, 1000, 50_000_000)).toBe(200_000)
  })
  it('keeps the size once a request takes about the target time', () => {
    expect(nextRequestBytes(4_000_000, 800, 1000, 50_000_000)).toBe(4_000_000)
  })
  it('never exceeds the cap', () => {
    expect(nextRequestBytes(40_000_000, 10, 1000, 50_000_000)).toBe(50_000_000)
  })
})

describe('ThroughputMeter', () => {
  it('counts bytes spread evenly over each transfer interval', () => {
    const m = new ThroughputMeter()
    // 1 MB over 0…1000 ms, then 1 MB over 1000…2000 ms.
    m.add(1_000_000, 0, 1000)
    m.add(1_000_000, 1000, 2000)
    expect(m.bytesBetween(500, 1500)).toBeCloseTo(1_000_000)
    expect(m.mbpsBetween(0, 2000)).toBeCloseTo(8)
  })

  it('adds up parallel transfers', () => {
    const m = new ThroughputMeter()
    m.add(1_000_000, 0, 1000)
    m.add(1_000_000, 0, 1000)
    expect(m.mbpsBetween(0, 1000)).toBeCloseTo(16)
  })

  it('a long upload request finishing after the warm-up only counts its share after it', () => {
    const m = new ThroughputMeter()
    m.add(2_000_000, 0, 2000)
    expect(m.bytesBetween(1000, 2000)).toBeCloseTo(1_000_000)
  })

  it('final skips the warm-up and ends at the last transfer', () => {
    const m = new ThroughputMeter()
    m.add(10_000_000, 0, 1000) // slow start burst, left out
    m.add(1_000_000, 1000, 2000)
    m.add(1_000_000, 2000, 3000)
    m.add(1_000_000, 3000, 4000)
    expect(m.finalMbps(0, 1000)).toBeCloseTo(8)
  })

  it('a phase cut short before the warm-up ends still leaves out its first 30 %', () => {
    const m = new ThroughputMeter()
    m.add(100_000, 0, 500) // slow start
    m.add(2_000_000, 500, 1000)
    // From 300 ms: 40 kB of the slow part + 2 MB, over 700 ms.
    expect(m.finalMbps(0, 1500)).toBeCloseTo((2_040_000 * 8) / 700 / 1000)
  })

  it('final is null with no transfers', () => {
    expect(new ThroughputMeter().finalMbps(0, 1000)).toBeNull()
  })

  it('peak is the best one-second window', () => {
    const m = new ThroughputMeter()
    m.add(500_000, 0, 1000) // 4 Mbps
    m.add(2_000_000, 1000, 2000) // 16 Mbps
    m.add(1_000_000, 2000, 3000) // 8 Mbps
    expect(m.peakMbps(1000)).toBeCloseTo(16)
  })

  it('peak of a phase shorter than the window is its average', () => {
    const m = new ThroughputMeter()
    m.add(1_000_000, 0, 500)
    expect(m.peakMbps(1000)).toBeCloseTo(16)
    expect(new ThroughputMeter().peakMbps(1000)).toBeNull()
  })

  it('totals the bytes moved', () => {
    const m = new ThroughputMeter()
    m.add(300, 0, 10)
    m.add(700, 5, 20)
    expect(m.totalBytes).toBe(1000)
  })
})
