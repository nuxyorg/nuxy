// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { NuxyPropertiesPanelElement } from './nuxy-properties-panel.ts'

const shadowCss = (NuxyPropertiesPanelElement.styles as { cssText: string }).cssText
const lightCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.css'), 'utf8')

describe('nuxy-properties-panel layout', () => {
  for (const [name, css] of [
    ['shadow styles', shadowCss],
    ['index.css', lightCss],
  ]) {
    it(`${name}: long unbreakable values wrap inside the panel instead of overflowing`, () => {
      expect(css).toContain('grid-template-columns: 90px minmax(0, 1fr)')
      const value = css.slice(css.indexOf('.nuxy-properties-panel__value'))
      expect(value).toContain('overflow-wrap: anywhere')
    })
  }
})

describe('nuxy-properties-panel max-lines', () => {
  for (const [name, css] of [
    ['shadow styles', shadowCss],
    ['index.css', lightCss],
  ]) {
    it(`${name}: clamps values to --_max-lines with an ellipsis`, () => {
      const value = css.slice(css.indexOf('.nuxy-properties-panel__value'))
      expect(value).toContain('-webkit-line-clamp: var(--_max-lines, 3)')
      expect(value).toContain('display: -webkit-box')
      expect(value).toContain('overflow: hidden')
    })
  }

  it('defaults max-lines to 3 and exposes the full value as a tooltip', async () => {
    const { render, html } = await import('@nuxyorg/core')
    render(
      html`<nuxy-properties-panel
        rows=${JSON.stringify([{ label: 'Addon', value: 'comet.elfhosted.com/very/long' }])}
      ></nuxy-properties-panel>`,
      document.body
    )
    const el = document.querySelector('nuxy-properties-panel')!
    await el.updateComplete
    expect(el.style.getPropertyValue('--_max-lines')).toBe('3')
    const value = el.shadowRoot!.querySelector('.nuxy-properties-panel__value')!
    expect(value.getAttribute('title')).toBe('comet.elfhosted.com/very/long')

    el.setAttribute('max-lines', '1')
    await el.updateComplete
    expect(el.style.getPropertyValue('--_max-lines')).toBe('1')
    document.body.replaceChildren()
  })
})
