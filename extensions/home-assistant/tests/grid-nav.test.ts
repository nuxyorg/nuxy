import { describe, it, expect } from 'vitest'
import { moveGridSelection } from '../utils/grid-nav.ts'

// cspell:disable
// W = full-width card (climate), n = regular tile
const wide = (kinds: string) => (i: number) => kinds[i] === 'W'

describe('moveGridSelection', () => {
  it('moves through a plain grid by columns', () => {
    const isWide = wide('nnnnnn')
    expect(moveGridSelection(6, 3, isWide, 1, 'down')).toBe(4)
    expect(moveGridSelection(6, 3, isWide, 4, 'up')).toBe(1)
    expect(moveGridSelection(6, 3, isWide, 1, 'up')).toBe(-1)
    expect(moveGridSelection(6, 3, isWide, 4, 'down')).toBe(4)
  })

  it('treats wide cards as one full row', () => {
    const isWide = wide('WWnnnnn')
    expect(moveGridSelection(7, 3, isWide, 0, 'down')).toBe(1)
    expect(moveGridSelection(7, 3, isWide, 1, 'down')).toBe(2)
    expect(moveGridSelection(7, 3, isWide, 3, 'up')).toBe(1)
    expect(moveGridSelection(7, 3, isWide, 4, 'up')).toBe(1)
    expect(moveGridSelection(7, 3, isWide, 3, 'down')).toBe(6)
    expect(moveGridSelection(7, 3, isWide, 4, 'down')).toBe(6) // clamps to last col of short row
    expect(moveGridSelection(7, 3, isWide, 0, 'up')).toBe(-1)
  })

  it('enters the list from the omnibar and moves left/right linearly', () => {
    const isWide = wide('Wnn')
    expect(moveGridSelection(3, 3, isWide, -1, 'down')).toBe(0)
    expect(moveGridSelection(3, 3, isWide, 0, 'right')).toBe(1)
    expect(moveGridSelection(3, 3, isWide, 1, 'left')).toBe(0)
    expect(moveGridSelection(3, 3, isWide, 0, 'left')).toBe(0)
    expect(moveGridSelection(3, 3, isWide, 2, 'right')).toBe(2)
    expect(moveGridSelection(0, 3, isWide, -1, 'down')).toBe(-1)
  })
})
