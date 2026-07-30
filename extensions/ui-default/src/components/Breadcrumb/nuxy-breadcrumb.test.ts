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
          separator="›"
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
})
