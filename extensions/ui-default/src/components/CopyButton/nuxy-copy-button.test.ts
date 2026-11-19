// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { NuxyCopyButtonElement } from './nuxy-copy-button.ts'

const hostBlock = () =>
  String((NuxyCopyButtonElement.styles as { cssText: string }).cssText).match(
    /:host\s*\{([^}]*)\}/
  )?.[1] ?? ''

describe('nuxy-copy-button', () => {
  it('is a compact control that a flex/grid parent does not stretch', () => {
    const host = hostBlock()
    expect(host).not.toMatch(/display:\s*contents/)
    expect(host).toMatch(/display:\s*inline-flex/)
    expect(host).toMatch(/width:\s*fit-content/)
    expect(host).toMatch(/align-self:\s*flex-start/)
  })

  it('renders the label and the copy icon', async () => {
    const el = document.createElement('nuxy-copy-button') as NuxyCopyButtonElement
    el.value = 'x'
    el.label = 'Copy'
    document.body.replaceChildren(el)
    await el.updateComplete
    const button = el.shadowRoot!.querySelector('button')!
    expect(button.textContent?.trim()).toBe('Copy')
    expect(button.querySelector('svg')).not.toBeNull()
  })
})
