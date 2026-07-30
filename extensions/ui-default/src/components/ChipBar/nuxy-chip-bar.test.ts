// @vitest-environment happy-dom

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-chip-bar.ts'

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-chip-bar', () => {
  it('emits select events in select mode', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const onSelect = vi.fn()

    render(
      html`
        <nuxy-chip-bar
          items=${JSON.stringify([
            { id: 'all', label: 'All' },
            { id: '1', label: 'S1' },
          ])}
          value="all"
          mode="select"
          @nuxy-chip-bar-select=${onSelect}
        ></nuxy-chip-bar>
      `,
      container
    )

    const bar = container.querySelector('nuxy-chip-bar')!
    await bar.updateComplete
    bar.shadowRoot!.querySelectorAll('button')[1]?.click()
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ detail: { id: '1' } }))
  })

  it('emits activate events in action mode', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const onActivate = vi.fn()

    render(
      html`
        <nuxy-chip-bar
          items=${JSON.stringify([{ id: 'kind', label: 'Type: All' }])}
          mode="action"
          @nuxy-chip-bar-activate=${onActivate}
        ></nuxy-chip-bar>
      `,
      container
    )

    const bar = container.querySelector('nuxy-chip-bar')!
    await bar.updateComplete
    bar.shadowRoot!.querySelector('button')?.click()
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ detail: { id: 'kind' } }))
  })
})
