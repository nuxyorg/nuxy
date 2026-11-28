import { describe, it, expect } from 'vitest'
import { scoreRingLook, SCORE_RING_RUNNING_COLOR } from '../score-ring.ts'

describe('scoreRingLook', () => {
  it('colors and marks a finished run by its grade', () => {
    expect(scoreRingLook('great', false)).toEqual({
      color: '--syntax-green',
      mark: 'great',
      variant: 'green',
    })
    expect(scoreRingLook('average', false).variant).toBe('orange')
    expect(scoreRingLook('poor', false).variant).toBe('red')
    expect(scoreRingLook('offline', false).mark).toBe('offline')
  })

  it('uses the running color while a run is in progress', () => {
    expect(scoreRingLook(null, true)).toEqual({
      color: SCORE_RING_RUNNING_COLOR,
      mark: 'running',
      variant: 'blue',
    })
  })

  it('is neutral when idle', () => {
    expect(scoreRingLook(null, false)).toEqual({ color: '', mark: 'idle', variant: '' })
  })

  it('prefers the grade over running', () => {
    expect(scoreRingLook('good', true).mark).toBe('good')
  })
})
