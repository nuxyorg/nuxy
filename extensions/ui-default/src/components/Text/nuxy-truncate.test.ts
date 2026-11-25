// @vitest-environment happy-dom

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, html } from '@nuxyorg/core'
import { NuxyTruncateElement } from './nuxy-truncate.ts'

const css = (NuxyTruncateElement.styles as { cssText: string }).cssText

/** Fakes layout: the text needs `textWidth` px, the host offers `hostWidth` px. */
function fakeLayout(el: NuxyTruncateElement, textWidth: number, hostWidth: number): void {
  const t = el.shadowRoot!.querySelector('.t') as HTMLElement
  Object.defineProperty(t, 'scrollWidth', { configurable: true, get: () => textWidth })
  Object.defineProperty(t, 'clientWidth', { configurable: true, get: () => hostWidth })
  Object.defineProperty(t, 'offsetWidth', { configurable: true, get: () => textWidth })
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => hostWidth })
}

async function mount(active: boolean): Promise<NuxyTruncateElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  render(html`<nuxy-truncate ?active=${active}>some long title</nuxy-truncate>`, host)
  const el = host.querySelector('nuxy-truncate') as NuxyTruncateElement
  await el.updateComplete
  return el
}

afterEach(() => document.body.replaceChildren())

describe('nuxy-truncate', () => {
  it('only drops the ellipsis while actually scrolling, not merely when active', () => {
    expect(css).not.toMatch(/:host\(\[active\]\)\s*\.t/)
    expect(css).toMatch(/:host\(\[scrolling\]\)\s*\.t\s*{[^}]*text-overflow: clip/)
  })

  it('active + no overflow keeps the ellipsis (no scrolling attribute)', async () => {
    const el = await mount(false)
    fakeLayout(el, 100, 200)
    el.active = true
    await el.updateComplete
    el.measure()
    expect(el.hasAttribute('scrolling')).toBe(false)
  })

  it('active + overflow starts scrolling by the overflow amount', async () => {
    const el = await mount(false)
    fakeLayout(el, 500, 200)
    el.active = true
    await el.updateComplete
    el.measure()
    expect(el.hasAttribute('scrolling')).toBe(true)
    expect(el.style.getPropertyValue('--_offset')).toBe('-300px')
  })

  it('re-measures later (e.g. after the window finishes resizing)', async () => {
    const el = await mount(true)
    fakeLayout(el, 100, 200)
    el.measure()
    expect(el.hasAttribute('scrolling')).toBe(false)

    fakeLayout(el, 500, 200) // container shrank / content changed
    el.measure()
    expect(el.hasAttribute('scrolling')).toBe(true)
  })

  it('stops scrolling when deactivated', async () => {
    const el = await mount(true)
    fakeLayout(el, 500, 200)
    el.measure()
    el.active = false
    await el.updateComplete
    el.measure()
    expect(el.hasAttribute('scrolling')).toBe(false)
  })
  it('re-measures when the text itself changes (long title → "Copied!")', async () => {
    const observed: Element[] = []
    let notify: (() => void) | null = null
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe(target: Element) {
          observed.push(target)
        }
        disconnect() {}
      }
    )
    try {
      const el = await mount(true)
      fakeLayout(el, 500, 200)
      el.measure()
      expect(el.hasAttribute('scrolling')).toBe(true)

      // The text span (not only the host) is observed: its width follows the text.
      const t = el.shadowRoot!.querySelector('.t')!
      expect(observed).toContain(t)

      fakeLayout(el, 60, 200) // "Copied!" fits
      notify!()
      await new Promise((r) => requestAnimationFrame(() => r(null)))
      expect(el.hasAttribute('scrolling')).toBe(false)
      expect(el.style.getPropertyValue('--_offset')).toBe('')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('the text span sizes to its content (so a resize observer sees text changes)', () => {
    expect(css).toMatch(/\.t\s*{[^}]*display: inline-block/)
    expect(css).toMatch(/\.t\s*{[^}]*max-width: 100%/)
    expect(css).toMatch(/:host\(\[scrolling\]\)\s*\.t\s*{[^}]*max-width: none/)
  })
})
