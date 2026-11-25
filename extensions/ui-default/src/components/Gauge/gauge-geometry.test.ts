import { describe, it, expect } from 'vitest'
import {
  GAUGE_START_DEG,
  GAUGE_SVG_ROTATE_DEG,
  GAUGE_SWEEP_DEG,
  clamp01,
  gaugeAngleDeg,
  gaugeArcLength,
  gaugeFillDash,
  gaugePoint,
  gaugeProgress,
  gaugeTrackDash,
} from './gauge-geometry.ts'

describe('gaugeProgress', () => {
  it('maps value into 0…1', () => {
    expect(gaugeProgress(16, 16, 30)).toBe(0)
    expect(gaugeProgress(30, 16, 30)).toBe(1)
    expect(gaugeProgress(23, 16, 30)).toBeCloseTo(0.5, 5)
  })

  it('clamps outside the range', () => {
    expect(gaugeProgress(10, 16, 30)).toBe(0)
    expect(gaugeProgress(40, 16, 30)).toBe(1)
  })
})

describe('gaugeAngleDeg / points', () => {
  it('starts at bottom-left and sweeps toward bottom-right', () => {
    expect(gaugeAngleDeg(0)).toBe(GAUGE_START_DEG)
    expect(gaugeAngleDeg(1)).toBe(GAUGE_START_DEG - GAUGE_SWEEP_DEG)
    expect(gaugeAngleDeg(0.5)).toBe(GAUGE_START_DEG - GAUGE_SWEEP_DEG / 2)
  })

  it('places start bottom-left, mid at top, end bottom-right', () => {
    const start = gaugePoint(100, 100, 80, 0)
    const mid = gaugePoint(100, 100, 80, 0.5)
    const end = gaugePoint(100, 100, 80, 1)
    expect(start.x).toBeLessThan(100)
    expect(start.y).toBeGreaterThan(100)
    expect(mid.x).toBeCloseTo(100, 5)
    expect(mid.y).toBeLessThan(100)
    expect(end.x).toBeGreaterThan(100)
    expect(end.y).toBeGreaterThan(100)
  })

  it('clamps progress helpers', () => {
    expect(clamp01(-1)).toBe(0)
    expect(clamp01(2)).toBe(1)
  })
})

describe('gauge dash geometry', () => {
  it('uses a 270° track with a 90° gap', () => {
    const { dash, gap } = gaugeTrackDash(100)
    const circ = 2 * Math.PI * 100
    expect(dash).toBeCloseTo(circ * 0.75, 6)
    expect(gap).toBeCloseTo(circ * 0.25, 6)
    expect(dash + gap).toBeCloseTo(circ, 6)
    expect(GAUGE_SVG_ROTATE_DEG).toBe(135)
  })

  it('scales fill dash with progress on the same circumference', () => {
    const r = 80
    const track = gaugeTrackDash(r)
    const half = gaugeFillDash(r, 0.5)
    expect(half.dash).toBeCloseTo(gaugeArcLength(r) * 0.5, 6)
    expect(half.dash + half.gap).toBeCloseTo(track.dash + track.gap, 6)
  })
})
