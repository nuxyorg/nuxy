// DEPRECATED: <nuxy-file-input> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-file-input.ts'

afterEach(() => document.body.replaceChildren())

async function mount(): Promise<HTMLElement & { updateComplete: Promise<boolean> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  render(html`<nuxy-file-input></nuxy-file-input>`, host)
  const el = host.querySelector('nuxy-file-input') as HTMLElement & {
    updateComplete: Promise<boolean>
  }
  await el.updateComplete
  return el
}

describe('nuxy-file-input', () => {
  it('opens the native file picker when the drop zone is clicked', async () => {
    const el = await mount()
    const native = el.shadowRoot!.querySelector('.nuxy-file-input__native') as HTMLInputElement
    const click = vi.spyOn(native, 'click').mockImplementation(() => {})
    ;(el as unknown as { onZoneClick: () => void }).onZoneClick()
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('opens the native file picker on Enter', async () => {
    const el = await mount()
    const native = el.shadowRoot!.querySelector('.nuxy-file-input__native') as HTMLInputElement
    const click = vi.spyOn(native, 'click').mockImplementation(() => {})
    ;(el as unknown as { onZoneKeyDown: (e: KeyboardEvent) => void }).onZoneKeyDown(
      new KeyboardEvent('keydown', { key: 'Enter' })
    )
    expect(click).toHaveBeenCalledTimes(1)
  })
})
