// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-circular-progress.ts'
import type { NuxyCircularProgressElement } from './nuxy-circular-progress.ts'

afterEach(() => {
  document.body.replaceChildren()
})

async function mount(template: ReturnType<typeof html>): Promise<NuxyCircularProgressElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  render(template, container)
  const el = container.querySelector('nuxy-circular-progress') as NuxyCircularProgressElement
  await el.updateComplete
  return el
}

describe('nuxy-circular-progress', () => {
  it('sets aria values for a determinate ring', async () => {
    const el = await mount(html`<nuxy-circular-progress value="40"></nuxy-circular-progress>`)
    expect(el.getAttribute('role')).toBe('progressbar')
    expect(el.getAttribute('aria-valuenow')).toBe('40')
  })

  it('maps a --token color onto the fill color variable', async () => {
    const el = await mount(
      html`<nuxy-circular-progress value="40" color="--syntax-green"></nuxy-circular-progress>`
    )
    expect(el.style.getPropertyValue('--nuxy-circular-progress-color')).toBe('var(--syntax-green)')
  })

  it('accepts a plain CSS color and clears it when removed', async () => {
    const el = await mount(
      html`<nuxy-circular-progress value="40" color="#f00"></nuxy-circular-progress>`
    )
    expect(el.style.getPropertyValue('--nuxy-circular-progress-color')).toBe('#f00')
    el.color = ''
    await el.updateComplete
    expect(el.style.getPropertyValue('--nuxy-circular-progress-color')).toBe('')
  })

  it('projects slotted content into the center', async () => {
    const el = await mount(
      html`<nuxy-circular-progress value="40"><span class="mark">✓</span></nuxy-circular-progress>`
    )
    const slot = el.shadowRoot!.querySelector(
      '.nuxy-circular-progress__center slot'
    ) as HTMLSlotElement
    expect(slot).toBeTruthy()
    expect(el.querySelector('.mark')).toBeTruthy()
  })
})
