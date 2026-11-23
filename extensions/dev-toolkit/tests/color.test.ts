// cspell:words colour rrggbb rrggbbaa
import { describe, it, expect } from 'vitest'
import { colorKind, COLOR_TOOL_ID } from '../utils/kinds/color.ts'
import { find, ids, value } from './helpers.ts'

describe('hex colour kind', () => {
  it('scores #rgb, #rgba, #rrggbb and #rrggbbaa 0.9', () => {
    for (const c of ['#f80', '#f80c', '#ff8800', '#FF8800CC']) expect(colorKind.detect(c)).toBe(0.9)
    expect(colorKind.detect('ff8800')).toBe(0)
    expect(colorKind.detect('#ff880')).toBe(0)
    expect(colorKind.detect('#ggg')).toBe(0)
  })

  it('hands over to Color Tool first', () => {
    expect(ids(colorKind, '#ff8800')).toEqual(['open', 'rgb', 'hsl', 'expanded'])
    expect(find(colorKind, '#ff8800', 'open').open).toEqual({
      toolId: COLOR_TOOL_ID,
      query: '#ff8800',
    })
    expect(COLOR_TOOL_ID).toBe('com.nuxy.color-tool')
  })

  it('converts to rgb() and hsl()', async () => {
    expect(await value(colorKind, '#ff8800', 'rgb')).toBe('rgb(255 136 0)')
    expect(await value(colorKind, '#f80', 'expanded')).toBe('#ff8800')
    expect(await value(colorKind, '#ff8800', 'hsl')).toBe('hsl(32 100% 50%)')
    expect(await value(colorKind, '#ff880080', 'rgb')).toBe('rgb(255 136 0 / 0.5)')
  })
})
