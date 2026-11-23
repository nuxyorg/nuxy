// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-sparkline.ts'
import { sparklineSegments, SPARKLINE_POINTS } from './nuxy-sparkline.ts'
import type { NuxySparklineElement } from './nuxy-sparkline.ts'

afterEach(() => {
  document.body.replaceChildren()
})

async function mount(template: ReturnType<typeof html>): Promise<NuxySparklineElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  render(template, container)
  const el = container.querySelector('nuxy-sparkline') as NuxySparklineElement
  await el.updateComplete
  return el
}

const lines = (el: NuxySparklineElement) =>
  [...el.shadowRoot!.querySelectorAll('polyline')].map((p) => p.getAttribute('points'))

describe('sparklineSegments', () => {
  it('holds 60 points by default', () => {
    expect(SPARKLINE_POINTS).toBe(60)
  })

  it('scales values between min and max, with y = 0 at the top', () => {
    expect(sparklineSegments([0, 50, 100], { min: 0, max: 100, points: 3 })).toEqual([
      '0,100 1,50 2,0',
    ])
  })

  it('right-aligns a short history so the line grows from the right edge', () => {
    expect(sparklineSegments([0, 100], { min: 0, max: 100, points: 5 })).toEqual(['3,100 4,0'])
  })

  it('keeps only the last `points` values', () => {
    expect(sparklineSegments([100, 100, 0, 50], { min: 0, max: 100, points: 2 })).toEqual([
      '0,100 1,50',
    ])
  })

  it('scales to the data when min / max are not given, and draws a flat line mid-height', () => {
    expect(sparklineSegments([10, 20], { points: 2 })).toEqual(['0,100 1,0'])
    expect(sparklineSegments([7, 7, 7], { points: 3 })).toEqual(['0,50 1,50 2,50'])
  })

  it('clamps values outside min..max', () => {
    expect(sparklineSegments([-5, 200], { min: 0, max: 100, points: 2 })).toEqual(['0,100 1,0'])
  })

  it('breaks the line at a missing value (null, NaN)', () => {
    expect(
      sparklineSegments([0, null, 100, 100, Number.NaN, 50], { min: 0, max: 100, points: 6 })
    ).toEqual(['0,100', '2,0 3,0', '5,50'])
  })

  it('draws nothing for an empty history', () => {
    expect(sparklineSegments([], { points: 60 })).toEqual([])
  })
})

describe('nuxy-sparkline', () => {
  it('renders one polyline from a JSON values attribute', async () => {
    const el = await mount(
      html`<nuxy-sparkline values="[0,50,100]" min="0" max="100" points="3"></nuxy-sparkline>`
    )
    expect(lines(el)).toEqual(['0,100 1,50 2,0'])
    const svg = el.shadowRoot!.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 2 100')
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
  })

  it('accepts values as a property and re-renders when it changes', async () => {
    const el = await mount(html`<nuxy-sparkline min="0" max="100" points="2"></nuxy-sparkline>`)
    el.values = [0, 100]
    await el.updateComplete
    expect(lines(el)).toEqual(['0,100 1,0'])
    el.values = [100, 0]
    await el.updateComplete
    expect(lines(el)).toEqual(['0,0 1,100'])
  })

  it('is an image with its label for assistive technology', async () => {
    const el = await mount(html`<nuxy-sparkline label="CPU, last minute"></nuxy-sparkline>`)
    expect(el.getAttribute('role')).toBe('img')
    expect(el.getAttribute('aria-label')).toBe('CPU, last minute')
  })

  it('uses the accent token by default and accepts a theme token as color', async () => {
    const a = await mount(html`<nuxy-sparkline values="[1,2]"></nuxy-sparkline>`)
    expect(a.style.getPropertyValue('--sparkline-color')).toBe('')
    const b = await mount(
      html`<nuxy-sparkline values="[1,2]" color="--syntax-green"></nuxy-sparkline>`
    )
    expect(b.style.getPropertyValue('--sparkline-color')).toBe('var(--syntax-green)')
  })

  it('ignores a color that is not a token name', async () => {
    const el = await mount(
      html`<nuxy-sparkline values="[1,2]" color="red; width: 100%"></nuxy-sparkline>`
    )
    expect(el.style.getPropertyValue('--sparkline-color')).toBe('')
  })

  it('fills the area under the line with `fill`', async () => {
    const plain = await mount(html`<nuxy-sparkline values="[0,100]" points="2"></nuxy-sparkline>`)
    expect(plain.shadowRoot!.querySelector('polygon')).toBeNull()
    const filled = await mount(
      html`<nuxy-sparkline values="[0,100]" min="0" max="100" points="2" fill></nuxy-sparkline>`
    )
    expect(filled.shadowRoot!.querySelector('polygon')!.getAttribute('points')).toBe(
      '0,100 0,100 1,0 1,100'
    )
  })

  it('ignores malformed values', async () => {
    const el = await mount(html`<nuxy-sparkline values="not json"></nuxy-sparkline>`)
    expect(lines(el)).toEqual([])
  })
})
