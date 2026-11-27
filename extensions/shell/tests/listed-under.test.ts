import { describe, it, expect } from 'vitest'
import { withoutListedUnder } from '../utils/listed-under.ts'

const item = (id: string, listedUnder?: unknown) => ({
  id,
  manifest: { id, name: id, version: '1', type: 'tool', listedUnder } as never,
})

const HUB = 'com.nuxy.pc-health'

describe('withoutListedUnder', () => {
  it('drops items listed under a hub that is installed', () => {
    const items = [item(HUB), item('nd', HUB), item('other')]
    expect(withoutListedUnder(items, new Set([HUB, 'nd', 'other'])).map((i) => i.id)).toEqual([
      HUB,
      'other',
    ])
  })

  it('keeps them when the hub is not installed (or disabled)', () => {
    const items = [item('nd', HUB), item('other')]
    expect(withoutListedUnder(items, new Set(['nd', 'other'])).map((i) => i.id)).toEqual([
      'nd',
      'other',
    ])
  })

  it('ignores a hub of itself and values that are not ids', () => {
    const items = [item('self', 'self'), item('num', 3), item('empty', '')]
    expect(withoutListedUnder(items, new Set(['self', 'num', 'empty']))).toHaveLength(3)
  })

  it('returns the same array when nothing is hidden', () => {
    const items = [item('a'), item('b')]
    expect(withoutListedUnder(items, new Set(['a', 'b']))).toBe(items)
  })
})
