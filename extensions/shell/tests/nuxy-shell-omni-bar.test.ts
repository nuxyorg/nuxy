// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import '../nuxy-shell-omni-bar.ts'
import type { NuxyShellOmniBarElement } from '../nuxy-shell-omni-bar.ts'

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-shell-omni-bar tool path', () => {
  it('separates tool path segments with chevron-right icons instead of a text glyph', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(html`<nuxy-shell-omni-bar></nuxy-shell-omni-bar>`, container)
    const bar = container.querySelector('nuxy-shell-omni-bar') as NuxyShellOmniBarElement
    bar.toolPath = ['Settings', 'Theme']
    await bar.updateComplete

    const seps = bar.shadowRoot!.querySelectorAll('.nuxy-shell-omni-bar__sep')
    // one before each segment + one trailing before the input
    expect(seps).toHaveLength(3)
    for (const sep of seps) {
      expect(sep.querySelector('nuxy-icon')?.getAttribute('name')).toBe('chevron-right')
      expect(sep.textContent?.trim()).toBe('')
    }
  })
})
