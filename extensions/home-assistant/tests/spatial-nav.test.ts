import { describe, it, expect } from 'vitest'
import { spatialMove, spatialMoveWithMemory, type SpatialItem } from '../utils/spatial-nav.ts'

const box = (id: string, x: number, y: number, w: number, h: number): SpatialItem => ({
  id,
  rect: { left: x, top: y, right: x + w, bottom: y + h },
})

// Roughly the AC card: gauge −/+ on the left, chip rows on the right, power top-right.
const card: SpatialItem[] = [
  box('power', 850, 0, 28, 28),
  box('fan:low', 300, 60, 10, 24),
  box('fan:auto', 370, 60, 40, 24),
  box('hvac:off', 300, 100, 30, 22),
  box('hvac:auto', 335, 100, 40, 22),
  box('hvac:cool', 380, 100, 40, 22),
  box('preset:none', 300, 145, 40, 22),
  box('preset:sleep', 345, 145, 40, 22),
  box('preset:wind_free', 520, 145, 60, 22),
  box('cooler', 170, 160, 32, 32),
  box('warmer', 210, 160, 32, 32),
  box('linked:a', 300, 190, 185, 38),
  box('linked:b', 490, 190, 185, 38),
  box('linked:c', 680, 190, 185, 38),
]

describe('spatialMove', () => {
  describe('a control nested inside another (problem badge in the gauge gap)', () => {
    // Gauge 124×124 at (12,50); the round problem badge sits in its bottom gap; fan row below;
    // a mode chip to the right, level with the top of the gauge.
    const nested: SpatialItem[] = [
      box('power', 500, 0, 28, 28),
      box('temp', 12, 50, 124, 124),
      box('problems', 61, 145, 26, 26),
      box('fan:auto', 40, 200, 40, 24),
      box('air', 90, 200, 26, 24),
      box('hvac:auto', 180, 60, 120, 24),
    ]

    it('↓ from the gauge enters the icon inside it, ↓ again leaves for the fan row', () => {
      expect(spatialMove(nested, 'temp', 'down')).toBe('problems')
      expect(spatialMove(nested, 'problems', 'down')).toBe('fan:auto')
    })

    it('↑ from the icon goes back to the gauge around it', () => {
      expect(spatialMove(nested, 'problems', 'up')).toBe('temp')
    })

    it('↑ from the fan row lands on the icon, not on the gauge that contains it', () => {
      expect(spatialMove(nested, 'fan:auto', 'up')).toBe('problems')
    })

    it('↑ from the gauge does not pick the icon below its centre', () => {
      expect(spatialMove(nested, 'temp', 'up')).toBe('power')
    })

    it('sideways moves from the gauge still reach the level chip', () => {
      expect(spatialMove(nested, 'temp', 'right')).toBe('hvac:auto')
      expect(spatialMove(nested, 'hvac:auto', 'left')).toBe('temp')
    })
  })

  it('goes to the nearest control in the same line', () => {
    expect(spatialMove(card, 'hvac:off', 'right')).toBe('hvac:auto')
    expect(spatialMove(card, 'cooler', 'right')).toBe('warmer')
  })

  it('crosses columns to whatever is level with the current control', () => {
    expect(spatialMove(card, 'warmer', 'right')).toBe('preset:none')
    expect(spatialMove(card, 'preset:none', 'left')).toBe('warmer')
  })

  it('picks the vertically nearest control that overlaps horizontally', () => {
    expect(spatialMove(card, 'linked:b', 'up')).toBe('preset:wind_free')
    expect(spatialMove(card, 'linked:a', 'up')).toBe('preset:sleep')
    expect(spatialMove(card, 'hvac:cool', 'down')).toBe('preset:sleep')
  })

  it('prefers the same line over a closer diagonal neighbour', () => {
    // linked:c is reachable diagonally, but the strict pass finds nothing → wider pass.
    expect(spatialMove(card, 'hvac:off', 'right')).toBe('hvac:auto')
    expect(spatialMove(card, 'linked:b', 'up')).toBe('preset:wind_free')
  })

  it('from the end of a row, prefers a far control within 45° over a near diagonal one', () => {
    // Real card at 1x: fan "Auto" row, power up-right in the header, mode chips just below.
    const real: SpatialItem[] = [
      box('power', 937, 113, 35, 34),
      box('fan:auto', 337, 185, 45, 26),
      box('hvac:dry', 404, 247, 36, 26),
      box('hvac:heat', 446, 247, 38, 26),
      box('warmer', 141, 315, 40, 40),
      box('hvac:off', 264, 247, 36, 26),
    ]
    expect(spatialMove(real, 'fan:auto', 'right')).toBe('power')
    expect(spatialMove(real, 'hvac:off', 'left')).toBe('warmer')
  })

  it('searches the whole half-plane when nothing is level or in the cone', () => {
    // Fan row → nothing level to the left; the gauge buttons are the only things there.
    expect(spatialMove(card, 'fan:low', 'left')).toBe('warmer')
    // Power sits up-right of the fan row, far outside the 45° cone.
    expect(spatialMove(card, 'fan:auto', 'up')).toBe('power')
    expect(spatialMove(card, 'hvac:off', 'left')).toBe('warmer')
    expect(spatialMove(card, 'preset:wind_free', 'right')).toBe('linked:c')
  })

  it('reaches far controls that are straight ahead', () => {
    expect(spatialMove(card, 'linked:c', 'up')).toBe('power')
  })

  it('returns null at the edges and for unknown ids', () => {
    expect(spatialMove(card, 'power', 'up')).toBeNull()
    expect(spatialMove(card, 'nope', 'down')).toBeNull()
  })

  it('reaches a full-width filter Reset bar from the right column and from More', () => {
    // Card layout: right-column presets above a full-width filter bar, then More.
    const withFilter: SpatialItem[] = [
      box('preset:sleep', 300, 140, 60, 40),
      box('preset:quiet', 370, 140, 60, 40),
      box('filter-reset', 40, 220, 400, 28),
      box('more', 40, 260, 400, 28),
    ]
    expect(spatialMove(withFilter, 'preset:quiet', 'down')).toBe('filter-reset')
    expect(spatialMove(withFilter, 'more', 'up')).toBe('filter-reset')
    expect(['preset:sleep', 'preset:quiet']).toContain(
      spatialMove(withFilter, 'filter-reset', 'up')
    )
    expect(spatialMove(withFilter, 'filter-reset', 'down')).toBe('more')
  })
})

describe('spatialMoveWithMemory', () => {
  it('returns to the origin when reversing the last move', () => {
    // Geometry alone would go up from preset:sleep to hvac:auto (closer centre).
    expect(spatialMove(card, 'preset:sleep', 'up')).toBe('hvac:auto')
    const memory = { from: 'hvac:cool', to: 'preset:sleep', dir: 'down' as const }
    expect(spatialMoveWithMemory(card, 'preset:sleep', 'up', memory)).toBe('hvac:cool')
  })

  it('ignores memory for other directions or a moved focus', () => {
    const memory = { from: 'linked:c', to: 'power', dir: 'up' as const }
    expect(spatialMoveWithMemory(card, 'power', 'left', memory)).toBe(
      spatialMove(card, 'power', 'left')
    )
    expect(spatialMoveWithMemory(card, 'linked:a', 'down', memory)).toBeNull()
  })
})
