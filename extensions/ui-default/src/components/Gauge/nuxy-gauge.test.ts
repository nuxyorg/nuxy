// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-gauge.ts'
import type { NuxyGaugeElement } from './nuxy-gauge.ts'

afterEach(() => {
  document.body.replaceChildren()
})

async function mount(template: ReturnType<typeof html>): Promise<NuxyGaugeElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  render(template, container)
  const el = container.querySelector('nuxy-gauge') as NuxyGaugeElement
  await el.updateComplete
  return el
}

describe('nuxy-gauge', () => {
  it('renders track, fill path up to the thumb, and thumb on the arc', async () => {
    const el = await mount(
      html`<nuxy-gauge value="23.5" min="16" max="30" size="180"></nuxy-gauge>`
    )
    const root = el.shadowRoot!
    const track = root.querySelector('.nuxy-gauge__track') as SVGCircleElement
    const fill = root.querySelector('.nuxy-gauge__fill') as SVGPathElement
    const thumb = root.querySelector('.nuxy-gauge__thumb') as SVGCircleElement
    expect(track).toBeTruthy()
    expect(fill).toBeTruthy()
    expect(thumb).toBeTruthy()
    const d = fill.getAttribute('d') ?? ''
    expect(d.startsWith('M ')).toBe(true)
    expect(d).toContain(' A ')
    // Path ends on the thumb.
    expect(d).toContain(`${thumb.getAttribute('cx')}`)
    expect(d).toContain(`${thumb.getAttribute('cy')}`)
    expect(el.getAttribute('role')).toBe('meter')
    expect(el.getAttribute('aria-valuenow')).toBe('23.5')
    expect(el.getThumbClientRect()).toBeInstanceOf(DOMRect)
  })

  it('keeps the thumb on the arc while a value change animates, then lands on it', async () => {
    const el = await mount(html`<nuxy-gauge value="16" min="16" max="30" size="180"></nuxy-gauge>`)
    const thumb = () => el.shadowRoot!.querySelector('.nuxy-gauge__thumb') as SVGCircleElement
    const track = el.shadowRoot!.querySelector('.nuxy-gauge__track') as SVGCircleElement
    const cx = Number(track.getAttribute('cx'))
    const cy = Number(track.getAttribute('cy'))
    const r = Number(track.getAttribute('r'))
    const onArc = () =>
      Math.hypot(Number(thumb().getAttribute('cx')) - cx, Number(thumb().getAttribute('cy')) - cy)

    let frames = 0
    el.addEventListener('nuxy-gauge-frame', () => {
      frames++
    })

    const start = thumb().getAttribute('cx')
    el.value = 30
    await el.updateComplete
    for (let i = 0; i < 4; i++) {
      await new Promise((res) => setTimeout(res, 40))
      await el.updateComplete
      expect(onArc()).toBeCloseTo(r, 4)
    }
    await new Promise((res) => setTimeout(res, 300))
    await el.updateComplete
    expect(frames).toBeGreaterThan(0)
    expect(thumb().getAttribute('cx')).not.toBe(start)
    expect(onArc()).toBeCloseTo(r, 4)
    // At max the thumb sits at the end of the arc (bottom-right).
    expect(Number(thumb().getAttribute('cx'))).toBeGreaterThan(cx)
    expect(Number(thumb().getAttribute('cy'))).toBeGreaterThan(cy)
  })

  it('creates the fill and secondary marker in the SVG namespace (else they never paint)', async () => {
    const el = await mount(
      html`<nuxy-gauge value="23" min="16" max="30" secondary="24" size="144"></nuxy-gauge>`
    )
    const root = el.shadowRoot!
    const SVG_NS = 'http://www.w3.org/2000/svg'
    expect(root.querySelector('.nuxy-gauge__fill')?.namespaceURI).toBe(SVG_NS)
    expect(root.querySelector('.nuxy-gauge__secondary')?.namespaceURI).toBe(SVG_NS)
  })

  it('omits fill at minimum and still shows the thumb', async () => {
    const el = await mount(html`<nuxy-gauge value="16" min="16" max="30"></nuxy-gauge>`)
    expect(el.shadowRoot!.querySelector('.nuxy-gauge__fill')).toBeNull()
    expect(el.shadowRoot!.querySelector('.nuxy-gauge__thumb')).toBeTruthy()
  })

  it('renders a secondary marker when provided', async () => {
    const el = await mount(
      html`<nuxy-gauge value="22" secondary="25" min="16" max="30"></nuxy-gauge>`
    )
    expect(el.shadowRoot!.querySelector('.nuxy-gauge__secondary')).toBeTruthy()
  })

  it('projects slotted center and actions content', async () => {
    const el = await mount(
      html`<nuxy-gauge value="22" min="16" max="30">
        <span>Heat</span>
        <button slot="actions">+</button>
      </nuxy-gauge>`
    )
    expect(el.textContent).toContain('Heat')
    expect(el.shadowRoot!.querySelector('.nuxy-gauge__actions slot')).toBeTruthy()
  })
})
