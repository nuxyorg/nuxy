import { describe, it, expect, vi } from 'vitest'
import type { ShellAction } from '@nuxyorg/core'
import { fitChips, fitCount, overflowPaletteActions } from '../utils/footer-overflow.ts'

describe('fitCount', () => {
  it('counts the leading chips whose right edge fits', () => {
    expect(fitCount([50, 120, 200, 260], 210)).toBe(3)
  })

  it('keeps a last chip that ends a subpixel past the rounded bar width', () => {
    // getBoundingClientRect is fractional, clientWidth is rounded: 412.6 vs 412.
    expect(fitCount([200, 412.6], 412)).toBe(2)
  })

  it('still drops a chip that is really cut', () => {
    expect(fitCount([200, 414], 412)).toBe(1)
  })

  it('returns all chips when everything fits', () => {
    expect(fitCount([50, 120], 500)).toBe(2)
  })

  it('stops at the first chip that does not fit (no gaps)', () => {
    expect(fitCount([50, 400, 100], 200)).toBe(1)
  })

  it('returns 0 when nothing fits or there are no chips', () => {
    expect(fitCount([300], 200)).toBe(0)
    expect(fitCount([], 200)).toBe(0)
  })
})

describe('overflowPaletteActions', () => {
  const a = (over: Partial<ShellAction>): ShellAction => ({
    label: 'x',
    hint: 'X',
    handler: vi.fn(),
    ...over,
  })

  it('turns hidden, runnable hints into Ctrl+K entries', () => {
    const hints = [
      a({ id: 'one', label: 'One' }),
      a({ id: 'two', label: 'Two', hint: ['⌃', 'U'] }),
      a({ id: 'three', label: 'Three' }),
    ]
    const out = overflowPaletteActions(hints, 1, [])
    expect(out.map((o) => o.id)).toEqual(['two', 'three'])
    expect(out[0]).toMatchObject({ label: 'Two', hint: ['⌃', 'U'], showInMenu: true })
    out[0].handler!()
    expect(hints[1].handler).toHaveBeenCalledTimes(1)
  })

  it('returns nothing when every hint is visible', () => {
    expect(overflowPaletteActions([a({ id: 'one' })], 1, [])).toEqual([])
  })

  it('skips hints already in the palette and display-only hints', () => {
    const hints = [
      a({ id: 'visible' }),
      a({ id: 'in-menu' }),
      a({ id: 'display', clickable: false }),
      a({ id: 'group', handler: undefined, children: [a({ id: 'child' })] }),
      a({ id: 'kept' }),
    ]
    const out = overflowPaletteActions(hints, 1, [a({ id: 'in-menu', showInMenu: true })])
    expect(out.map((o) => o.id)).toEqual(['kept'])
  })

  it('gives id-less hints a stable id from their label', () => {
    const out = overflowPaletteActions([a({ label: 'Shown' }), a({ label: 'Run it' })], 1, [])
    expect(out[0].id).toBe('footer-overflow:Run it')
  })
})

describe('fitChips', () => {
  it('measures the bar and the chips in the same (zoomed) space', () => {
    // At 150% zoom: rects are zoomed (bar 944px wide), clientWidth would be 630.
    const bar = { left: 10, width: 944.4 }
    const chips = [{ right: 148 }, { right: 310 }, { right: 458 }, { right: 733 }]
    expect(fitChips(bar, chips)).toBe(4)
  })

  it('drops the chips past the bar edge', () => {
    expect(fitChips({ left: 0, width: 300 }, [{ right: 200 }, { right: 420 }])).toBe(1)
  })
})
