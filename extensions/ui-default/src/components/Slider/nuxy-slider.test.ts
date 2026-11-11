// @vitest-environment happy-dom

import { describe, it, expect, beforeEach } from 'vitest'
import './nuxy-slider.ts'
import type { NuxySliderElement } from './nuxy-slider.ts'

function input(el: NuxySliderElement): HTMLInputElement {
  return el.shadowRoot!.querySelector('input')!
}

describe('nuxy-slider', () => {
  let el: NuxySliderElement

  beforeEach(async () => {
    el = document.createElement('nuxy-slider') as NuxySliderElement
    el.setAttribute('min', '0')
    el.setAttribute('max', '150')
    el.setAttribute('value', '40')
    document.body.replaceChildren(el)
    await el.updateComplete
  })

  it('renders the initial value attribute', () => {
    expect(input(el).value).toBe('40')
  })

  it('applies programmatic value attribute updates', async () => {
    el.setAttribute('value', '55')
    await el.updateComplete
    expect(input(el).value).toBe('55')
  })

  it('applies programmatic updates after a user drag', async () => {
    const changes: number[] = []
    el.addEventListener('nuxy-slider-change', (e) =>
      changes.push((e as CustomEvent<{ value: number }>).detail.value)
    )
    input(el).value = '90'
    input(el).dispatchEvent(new Event('input'))
    await el.updateComplete
    expect(changes).toEqual([90])
    expect(el.value).toBe(90)

    el.value = 60
    await el.updateComplete
    expect(input(el).value).toBe('60')
    el.setAttribute('value', '65')
    await el.updateComplete
    expect(input(el).value).toBe('65')
  })

  it('falls back to default-value when no value is set', async () => {
    const d = document.createElement('nuxy-slider') as NuxySliderElement
    d.setAttribute('max', '10')
    d.setAttribute('default-value', '3')
    document.body.appendChild(d)
    await d.updateComplete
    expect(input(d).value).toBe('3')
  })
})
