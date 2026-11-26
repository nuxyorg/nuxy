import { describe, it, expect } from 'vitest'
import {
  springFromDampingRatio,
  tickSpring,
  simulateSpring,
  GEOMETRY_SPRING,
  GEOMETRY_STIFFNESS,
  GEOMETRY_DAMPING_RATIO,
  type Spring1D,
} from '../spring.ts'

describe('springFromDampingRatio', () => {
  it('maps stiffness + dampingRatio into discrete { stiffness, damping }', () => {
    const p = springFromDampingRatio(0.32, 1)
    expect(p.stiffness).toBe(0.32)
    expect(p.damping).toBeGreaterThan(0.05)
    expect(p.damping).toBeLessThan(0.95)
  })

  it('raises velocity retention when dampingRatio drops (more bounce)', () => {
    const critical = springFromDampingRatio(0.32, 1)
    const under = springFromDampingRatio(0.32, 0.7)
    expect(under.damping).toBeGreaterThan(critical.damping)
  })
})

describe('GEOMETRY_SPRING (near-critical)', () => {
  it('is derived from the documented stiffness + dampingRatio', () => {
    expect(GEOMETRY_SPRING).toEqual(
      springFromDampingRatio(GEOMETRY_STIFFNESS, GEOMETRY_DAMPING_RATIO)
    )
  })

  it('overshoots by at most ~2% of travel from rest', () => {
    const { maxOvershootRatio } = simulateSpring(GEOMETRY_SPRING, 0, 400)
    expect(maxOvershootRatio).toBeLessThanOrEqual(0.02)
  })

  it('settles within ~200–250ms at 60fps (12–15 frames)', () => {
    const { settleFrames } = simulateSpring(GEOMETRY_SPRING, 0, 400)
    expect(settleFrames).toBeGreaterThanOrEqual(10)
    expect(settleFrames).toBeLessThanOrEqual(16)
  })

  it('tickSpring returns false once at rest', () => {
    const s: Spring1D = { value: 0, velocity: 0, target: 10 }
    let moving = true
    for (let i = 0; i < 60 && moving; i++) {
      moving = tickSpring(s, GEOMETRY_SPRING.stiffness, GEOMETRY_SPRING.damping)
    }
    expect(moving).toBe(false)
    expect(Math.abs(s.value - s.target)).toBeLessThan(0.5)
  })
})
