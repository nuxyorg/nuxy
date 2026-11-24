// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-progress-bar.ts'
import type { NuxyProgressBarElement } from './nuxy-progress-bar.ts'

afterEach(() => {
  document.body.replaceChildren()
})

async function mount(template: ReturnType<typeof html>): Promise<NuxyProgressBarElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  render(template, container)
  const el = container.querySelector('nuxy-progress-bar') as NuxyProgressBarElement
  await el.updateComplete
  return el
}

describe('nuxy-progress-bar', () => {
  it('without segments: one track filled to value/max', async () => {
    const el = await mount(html`<nuxy-progress-bar value="25" max="100"></nuxy-progress-bar>`)
    const fills = el.shadowRoot!.querySelectorAll('.nuxy-progress__fill')
    expect(fills).toHaveLength(1)
    expect((fills[0] as HTMLElement).style.width).toBe('25%')
    expect(el.shadowRoot!.querySelector('.nuxy-progress__segment')).toBeNull()
  })

  it('instant reflects and disables the width transition', async () => {
    const el = await mount(
      html`<nuxy-progress-bar instant value="40" max="100"></nuxy-progress-bar>`
    )
    expect(el.hasAttribute('instant')).toBe(true)
    const sheet = el.shadowRoot!.adoptedStyleSheets?.[0]
    const css = sheet ? [...sheet.cssRules].map((r) => r.cssText).join('\n') : ''
    expect(css).toContain(':host([instant])')
    expect(css).toMatch(/transition:\s*none/)
  })

  it('segments: one section per part, each filled on its own', async () => {
    const segments = JSON.stringify([
      { value: 1, max: 1 },
      { value: 3, max: 12 },
      { value: 0, max: null },
    ])
    const el = await mount(html`<nuxy-progress-bar segments=${segments}></nuxy-progress-bar>`)
    const parts = [...el.shadowRoot!.querySelectorAll('.nuxy-progress__segment')]
    expect(parts).toHaveLength(3)
    const fill = (i: number) => parts[i].querySelector('.nuxy-progress__fill') as HTMLElement
    expect(fill(0).style.width).toBe('100%')
    expect(fill(1).style.width).toBe('25%')
    expect(fill(2).classList.contains('nuxy-progress__fill--indeterminate')).toBe(true)
    // Overall value over the known segments: (1 + 0.25 + 0) / 3.
    expect(el.getAttribute('aria-valuenow')).toBe('42')
  })

  it('ignores malformed segments', async () => {
    const el = await mount(
      html`<nuxy-progress-bar segments="not json" value="10" max="20"></nuxy-progress-bar>`
    )
    expect(el.shadowRoot!.querySelector('.nuxy-progress__segment')).toBeNull()
    expect((el.shadowRoot!.querySelector('.nuxy-progress__fill') as HTMLElement).style.width).toBe(
      '50%'
    )
  })
})

describe('nuxy-progress-bar segment colors', () => {
  const fills = (el: NuxyProgressBarElement) =>
    [...el.shadowRoot!.querySelectorAll('.nuxy-progress__segment .nuxy-progress__fill')].map((f) =>
      (f as HTMLElement).style.getPropertyValue('--segment-color')
    )

  it('gives each segment a distinct color from the theme palette by default', async () => {
    const segments = JSON.stringify([
      { value: 1, max: 2 },
      { value: 1, max: 2 },
      { value: 1, max: 2 },
    ])
    const el = await mount(html`<nuxy-progress-bar segments=${segments}></nuxy-progress-bar>`)
    const colors = fills(el)
    expect(colors).toHaveLength(3)
    expect(new Set(colors).size).toBe(3)
    expect(colors[0]).toBe('var(--control-accent)')
    for (const c of colors) expect(c).toMatch(/^var\(--[a-z-]+\)$/)
  })

  it('accepts a color per segment (a token name or a CSS color)', async () => {
    const segments = JSON.stringify([
      { value: 1, max: 2, color: '--syntax-green' },
      { value: 1, max: 2, color: '#ff0000' },
    ])
    const el = await mount(html`<nuxy-progress-bar segments=${segments}></nuxy-progress-bar>`)
    expect(fills(el)).toEqual(['var(--syntax-green)', '#ff0000'])
  })

  it('ignores a color that could inject other CSS', async () => {
    const segments = JSON.stringify([{ value: 1, max: 2, color: 'red; width: 100%' }])
    const el = await mount(html`<nuxy-progress-bar segments=${segments}></nuxy-progress-bar>`)
    expect(fills(el)).toEqual(['var(--control-accent)'])
  })
})
