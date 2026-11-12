import { describe, it, expect } from 'vitest'
import {
  createPressDetector,
  isInsideRect,
  isOutsideAll,
} from '../nuxy-island@nuxyorg/outside-click.js'

const BUTTONS = 0b111 << 8 // like Clutter BUTTON1..3_MASK

describe('createPressDetector', () => {
  it('reports a press only on the rising edge of a button mask', () => {
    const pressed = createPressDetector(BUTTONS, 0)
    expect(pressed(0)).toBe(false)
    expect(pressed(1 << 8)).toBe(true) // button 1 goes down
    expect(pressed(1 << 8)).toBe(false) // still held
    expect(pressed(0)).toBe(false) // released
    expect(pressed(1 << 10)).toBe(true) // button 3 goes down
  })

  it('ignores a button already held when watching starts', () => {
    const pressed = createPressDetector(BUTTONS, 1 << 8)
    expect(pressed(1 << 8)).toBe(false)
    expect(pressed(0)).toBe(false)
    expect(pressed(1 << 8)).toBe(true)
  })

  it('ignores keyboard modifiers', () => {
    const SHIFT = 1
    const pressed = createPressDetector(BUTTONS, 0)
    expect(pressed(SHIFT)).toBe(false)
    expect(pressed(SHIFT | (1 << 8))).toBe(true)
  })

  it('counts a second button going down while one is held as a new press', () => {
    const pressed = createPressDetector(BUTTONS, 0)
    expect(pressed(1 << 8)).toBe(true)
    expect(pressed((1 << 8) | (1 << 10))).toBe(true)
  })
})

describe('isInsideRect / isOutsideAll', () => {
  const island = { x: 100, y: 100, width: 200, height: 80 }
  const dot = { x: 20, y: 1060, width: 8, height: 8 }

  it('uses half-open rects', () => {
    expect(isInsideRect(100, 100, island)).toBe(true)
    expect(isInsideRect(299, 179, island)).toBe(true)
    expect(isInsideRect(300, 150, island)).toBe(false)
    expect(isInsideRect(150, 180, island)).toBe(false)
  })

  it('is outside only when no rect contains the point', () => {
    expect(isOutsideAll(500, 500, [island, dot])).toBe(true)
    expect(isOutsideAll(150, 150, [island, dot])).toBe(false)
    expect(isOutsideAll(22, 1062, [island, dot])).toBe(false)
    expect(isOutsideAll(1, 1, [])).toBe(true)
  })
})
