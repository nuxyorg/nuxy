import { describe, it, expect } from 'vitest'
import { gradeOf, metricScore, scoreResult } from '../utils/score.ts'
import type { SpeedResult } from '../types.ts'

const BASE: SpeedResult = {
  pingMs: 8,
  pingMinMs: 7,
  pingMaxMs: 10,
  jitterMs: 1,
  downloadMbps: 500,
  downloadPeakMbps: 520,
  uploadMbps: 100,
  uploadPeakMbps: 110,
  loadedDownMs: 20,
  loadedDownJitterMs: 2,
  loadedUpMs: 25,
  loadedUpJitterMs: 2,
  server: null,
  ip: null,
  isp: null,
  bytesDown: 1,
  bytesUp: 1,
}

describe('metricScore', () => {
  const speed = { great: 50, good: 25, average: 10, zero: 0 }
  const delay = { great: 15, good: 35, average: 70, zero: 200 }

  it('maps the thresholds to 100 / 75 / 50 / 0 when higher is better', () => {
    expect(metricScore(80, speed)).toBe(100)
    expect(metricScore(50, speed)).toBe(100)
    expect(metricScore(25, speed)).toBe(75)
    expect(metricScore(10, speed)).toBe(50)
    expect(metricScore(0, speed)).toBe(0)
    expect(metricScore(37.5, speed)).toBeCloseTo(87.5)
    expect(metricScore(5, speed)).toBeCloseTo(25)
  })

  it('works the other way round when lower is better', () => {
    expect(metricScore(5, delay)).toBe(100)
    expect(metricScore(35, delay)).toBe(75)
    expect(metricScore(52.5, delay)).toBeCloseTo(62.5)
    expect(metricScore(135, delay)).toBeCloseTo(25)
    expect(metricScore(300, delay)).toBe(0)
  })
})

describe('gradeOf', () => {
  it('bands the score', () => {
    expect(gradeOf(100)).toBe('great')
    expect(gradeOf(85)).toBe('great')
    expect(gradeOf(84)).toBe('good')
    expect(gradeOf(65)).toBe('good')
    expect(gradeOf(64)).toBe('average')
    expect(gradeOf(45)).toBe('average')
    expect(gradeOf(44)).toBe('poor')
  })
})

describe('scoreResult', () => {
  it('a fast, steady connection is great at everything', () => {
    const s = scoreResult(BASE)!
    expect(s.overall).toBe(100)
    expect(s.grade).toBe('great')
    expect(s.useCases.map((u) => [u.id, u.grade])).toEqual([
      ['streaming', 'great'],
      ['gaming', 'great'],
      ['calls', 'great'],
    ])
  })

  it('a slow connection is poor', () => {
    const s = scoreResult({
      ...BASE,
      downloadMbps: 2,
      uploadMbps: 0.5,
      pingMs: 120,
      jitterMs: 25,
      loadedDownMs: 400,
      loadedUpMs: 900,
    })!
    expect(s.grade).toBe('poor')
    expect(s.useCases.find((u) => u.id === 'streaming')!.grade).toBe('poor')
    expect(s.useCases.find((u) => u.id === 'calls')!.grade).toBe('poor')
  })

  it('bufferbloat pulls gaming down even on a fast line', () => {
    const s = scoreResult({ ...BASE, loadedDownMs: 600, loadedUpMs: 700 })!
    const gaming = s.useCases.find((u) => u.id === 'gaming')!
    expect(['average', 'poor']).toContain(gaming.grade)
    expect(s.useCases.find((u) => u.id === 'streaming')!.grade).not.toBe('great')
    expect(s.overall).toBeLessThan(85)
  })

  it('leaves out latency under load when it was not measured', () => {
    const s = scoreResult({ ...BASE, loadedDownMs: null, loadedUpMs: null })!
    expect(s.overall).toBe(100)
  })

  it('cannot score a test without speeds or ping', () => {
    expect(scoreResult({ ...BASE, downloadMbps: null })).toBeNull()
    expect(scoreResult({ ...BASE, uploadMbps: null })).toBeNull()
    expect(scoreResult({ ...BASE, pingMs: null })).toBeNull()
  })
})
