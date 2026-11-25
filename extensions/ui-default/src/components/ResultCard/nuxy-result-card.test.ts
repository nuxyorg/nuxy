// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, vi } from 'vitest'
import './nuxy-result-card.ts'
import { NuxyResultCardElement } from './nuxy-result-card.ts'

describe('nuxy-result-card', () => {
  let card: NuxyResultCardElement
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    card = document.createElement('nuxy-result-card') as NuxyResultCardElement
    card.itemId = 'calc'
    card.value = '42'
    card.title = '6 * 7'
    document.body.replaceChildren(card)
    await card.updateComplete
  })

  it('copies the value on click by default', () => {
    const onCopy = vi.fn()
    card.addEventListener('nuxy-result-card-copy', onCopy)
    card.click()
    expect(writeText).toHaveBeenCalledWith('42')
    expect(onCopy).toHaveBeenCalled()
  })

  it('dispatches activate instead of copying when actionable', async () => {
    card.actionable = true
    await card.updateComplete
    const onCopy = vi.fn()
    const onActivate = vi.fn()
    card.addEventListener('nuxy-result-card-copy', onCopy)
    card.addEventListener('nuxy-result-card-activate', onActivate)
    card.click()
    expect(writeText).not.toHaveBeenCalled()
    expect(onCopy).not.toHaveBeenCalled()
    expect((onActivate.mock.calls[0][0] as CustomEvent).detail).toEqual({ id: 'calc' })
  })

  it('renders a compact icon when set', async () => {
    expect(card.shadowRoot?.querySelector('nuxy-icon')).toBeNull()
    card.icon = 'weather-sun'
    await card.updateComplete
    const icon = card.shadowRoot?.querySelector('nuxy-icon')
    expect(icon?.getAttribute('name')).toBe('weather-sun')
    expect(icon?.getAttribute('size')).toBe('20')
  })

  it('shows the provider name as an accent tag (theme accent, not cyan)', async () => {
    card.providerName = 'Calculator'
    await card.updateComplete
    const tag = card.shadowRoot?.querySelector('nuxy-tag')
    expect(tag?.textContent).toBe('Calculator')
    expect(tag?.getAttribute('variant')).toBe('accent')
  })

  it('exposes the subtitle as a title tooltip and wraps text for ellipsis', async () => {
    const text = card.shadowRoot?.querySelector('.nuxy-result-card__text')
    const title = card.shadowRoot?.querySelector('.nuxy-result-card__title')
    expect(text).toBeTruthy()
    expect(title?.getAttribute('title')).toBe('6 * 7')
    expect(title?.textContent).toBe('6 * 7')
  })

  it('uses list-row chrome (inset highlight, no bordered box)', () => {
    const styles = NuxyResultCardElement.styles
    const cssText = Array.isArray(styles) ? styles.map((s) => s.cssText).join('') : styles.cssText
    expect(cssText).toContain(':host::before')
    expect(cssText).toContain('isolation: isolate')
    expect(cssText).not.toMatch(/border:\s*1px solid rgba\(255/)
  })
})
