import { describe, it, expect } from 'vitest'
import { combineScores, gradeOf, jitter, median, metricScore } from '../measure.ts'

describe('median', () => {
  it('takes the middle value, or the mean of the two middle ones', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
  it('does not reorder its input', () => {
    const xs = [3, 1, 2]
    median(xs)
    expect(xs).toEqual([3, 1, 2])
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

  it('handles a great threshold of zero (e.g. packet loss)', () => {
    const loss = { great: 0, good: 1, average: 2, zero: 10 }
    expect(metricScore(0, loss)).toBe(100)
    expect(metricScore(1, loss)).toBe(75)
    expect(metricScore(6, loss)).toBeCloseTo(25)
    expect(metricScore(100, loss)).toBe(0)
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

describe('combineScores', () => {
  it('is half the mean, half the worst score, rounded', () => {
    expect(combineScores([100, 100])).toBe(100)
    expect(combineScores([100, 0])).toBe(25)
    expect(combineScores([90, 60, 30])).toBe(45)
  })
  it('is null for no scores', () => {
    expect(combineScores([])).toBeNull()
  })
})
