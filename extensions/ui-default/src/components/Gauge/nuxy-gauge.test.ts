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
  it('renders track, fill, and thumb on the same circle', async () => {
    const el = await mount(
      html`<nuxy-gauge value="23.5" min="16" max="30" size="180"></nuxy-gauge>`
    )
    const root = el.shadowRoot!
    const track = root.querySelector('.nuxy-gauge__track') as SVGCircleElement
    const fill = root.querySelector('.nuxy-gauge__fill') as SVGCircleElement
    const thumb = root.querySelector('.nuxy-gauge__thumb') as SVGCircleElement
    expect(track).toBeTruthy()
    expect(fill).toBeTruthy()
    expect(thumb).toBeTruthy()
    expect(track.getAttribute('cx')).toBe(fill.getAttribute('cx'))
    expect(track.getAttribute('cy')).toBe(fill.getAttribute('cy'))
    expect(track.getAttribute('r')).toBe(fill.getAttribute('r'))
    expect(track.getAttribute('transform')).toBe(fill.getAttribute('transform'))
    expect(el.getAttribute('role')).toBe('meter')
    expect(el.getAttribute('aria-valuenow')).toBe('23.5')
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
