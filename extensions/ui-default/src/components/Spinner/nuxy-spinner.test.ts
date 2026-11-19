// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import './nuxy-spinner.ts'
import { NuxySpinnerElement } from './nuxy-spinner.ts'

async function circleFor(size: string) {
  const el = document.createElement('nuxy-spinner') as NuxySpinnerElement
  el.size = size
  document.body.replaceChildren(el)
  await el.updateComplete
  const c = el.shadowRoot!.querySelector('circle')!
  return { r: Number(c.getAttribute('r')), dash: c.getAttribute('stroke-dasharray')! }
}

describe('nuxy-spinner', () => {
  it('leaves the dash pattern to the per-size SVG attributes (no fixed CSS dash)', () => {
    const cssText = String((NuxySpinnerElement.styles as { cssText: string }).cssText)
    expect(cssText).not.toMatch(/stroke-dash(array|offset)\s*:/)
  })

  it.each(['sm', 'md', 'lg', '48'])('draws a visible gap at size %s', async (size) => {
    const { r, dash } = await circleFor(size)
    const circumference = 2 * Math.PI * r
    const [arc, gap] = dash.split(/[\s,]+/).map(Number)
    expect(arc).toBeGreaterThan(0)
    expect(arc).toBeLessThan(circumference * 0.85)
    expect(gap).toBeGreaterThanOrEqual(circumference - arc)
  })
})
