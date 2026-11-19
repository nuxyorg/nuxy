// @vitest-environment happy-dom

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-breadcrumb.ts'

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-breadcrumb', () => {
  it('emits navigate events for clickable segments', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const onNavigate = vi.fn()

    render(
      html`
        <nuxy-breadcrumb
          items=${JSON.stringify([
            { label: 'Search', index: 0 },
            { label: 'Title', index: 1 },
          ])}
          @nuxy-breadcrumb-navigate=${onNavigate}
        ></nuxy-breadcrumb>
      `,
      container
    )

    const breadcrumb = container.querySelector('nuxy-breadcrumb')!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelector('button')?.click()
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ detail: { index: 0 } }))
  })

  it('separates segments with a chevron-right icon by default', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(
      html`<nuxy-breadcrumb
        items=${JSON.stringify([{ label: 'A' }, { label: 'B' }, { label: 'C' }])}
      ></nuxy-breadcrumb>`,
      container
    )
    const breadcrumb = container.querySelector('nuxy-breadcrumb')!
    await breadcrumb.updateComplete
    const seps = breadcrumb.shadowRoot!.querySelectorAll('.nuxy-breadcrumb__sep')
    expect(seps).toHaveLength(2)
    for (const sep of seps) {
      expect(sep.querySelector('nuxy-icon')?.getAttribute('name')).toBe('chevron-right')
      expect(sep.textContent?.trim()).toBe('')
    }
  })
})
