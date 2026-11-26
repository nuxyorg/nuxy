import { describe, it, expect } from 'vitest'
import { atPosition, edgeOf, islandPosition } from '../nuxy-island@nuxyorg/placement.js'
import { islandLayout, islandWindowSize } from '../../../src/electron/island/geometry.ts'

const monitor = { x: 0, y: 0, width: 1920, height: 1080 }

describe('edgeOf', () => {
  it('picks the monitor edge nearest to the dot', () => {
    expect(edgeOf({ x: 956, y: 1060, width: 8, height: 8 }, monitor)).toBe('bottom')
    expect(edgeOf({ x: 1800, y: 10, width: 8, height: 8 }, monitor)).toBe('top')
    expect(edgeOf({ x: 10, y: 500, width: 8, height: 8 }, monitor)).toBe('left')
    expect(edgeOf({ x: 1905, y: 500, width: 8, height: 8 }, monitor)).toBe('right')
  })

  it('uses the panel shape when given (a dot in a corner is closer to the side edge)', () => {
    const m = { x: 0, y: 0, width: 2304, height: 1296 }
    const dot = { x: 12, y: 1273, width: 8, height: 8 }
    expect(edgeOf(dot, m)).toBe('left')
    expect(edgeOf(dot, m, { x: 0, y: 1259, width: 2304, height: 37 })).toBe('bottom')
    expect(edgeOf(dot, m, { x: 0, y: 0, width: 36, height: 1296 })).toBe('left')
  })

  it('works on a secondary monitor', () => {
    const m2 = { x: 1920, y: 0, width: 1080, height: 1920 }
    expect(edgeOf({ x: 2400, y: 1900, width: 8, height: 8 }, m2)).toBe('bottom')
  })
})

describe('islandPosition matches the kernel layout (src/electron/island/geometry.ts)', () => {
  const cases = [
    { x: 956, y: 1058, width: 8, height: 8, edge: 'bottom', monitor },
    { x: 20, y: 1058, width: 8, height: 8, edge: 'bottom', monitor },
    { x: 1910, y: 12, width: 8, height: 8, edge: 'top', monitor },
    { x: 14, y: 536, width: 8, height: 8, edge: 'left', monitor },
    { x: 1898, y: 1070, width: 8, height: 8, edge: 'right', monitor },
  ]
  for (const a of cases) {
    it(`${a.edge} @ ${a.x},${a.y}`, () => {
      const size = islandWindowSize(a.edge)
      const { x, y } = islandLayout(a).bounds
      expect(islandPosition(a, size)).toEqual({ x, y })
    })
  }
})

describe('atPosition', () => {
  it('is true only when the frame sits exactly on the target', () => {
    expect(atPosition({ x: 750, y: 840, width: 420, height: 240 }, { x: 750, y: 840 })).toBe(true)
    // Mutter's first placement (center-new-windows) before our move landed.
    expect(atPosition({ x: 750, y: 420, width: 420, height: 240 }, { x: 750, y: 840 })).toBe(false)
  })
})
