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
    bar.toolPath = [{ name: 'Settings' }, { name: 'Theme' }]
    await bar.updateComplete

    const seps = bar.shadowRoot!.querySelectorAll('.nuxy-shell-omni-bar__sep')
    // one before each segment + one trailing before the input
    expect(seps).toHaveLength(3)
    for (const sep of seps) {
      expect(sep.querySelector('nuxy-icon')?.getAttribute('name')).toBe('chevron-right')
      expect(sep.textContent?.trim()).toBe('')
    }
  })

  async function mount(path: NuxyShellOmniBarElement['toolPath']) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(html`<nuxy-shell-omni-bar></nuxy-shell-omni-bar>`, container)
    const bar = container.querySelector('nuxy-shell-omni-bar') as NuxyShellOmniBarElement
    bar.toolPath = path
    await bar.updateComplete
    return bar.shadowRoot!
  }

  it('shows a parent tool as its icon, named in title and aria-label', async () => {
    const root = await mount([{ name: 'Nyaa Search', icon: 'play' }, { name: 'qBittorrent' }])
    const parent = root.querySelector('.nuxy-shell-omni-bar__tool-name--parent')!
    const icon = parent.querySelector('nuxy-icon')
    expect(icon?.getAttribute('name')).toBe('play')
    expect(parent.getAttribute('title')).toBe('Nyaa Search')
    expect(parent.getAttribute('aria-label')).toBe('Nyaa Search')
    expect(parent.textContent?.trim()).toBe('')
  })

  it('keeps the active tool as text even when it has an icon', async () => {
    const root = await mount([
      { name: 'Nyaa Search', icon: 'play' },
      { name: 'qBittorrent', icon: 'download' },
    ])
    const names = root.querySelectorAll('.nuxy-shell-omni-bar__tool-name')
    const active = names[names.length - 1]
    expect(active.classList.contains('nuxy-shell-omni-bar__tool-name--parent')).toBe(false)
    expect(active.textContent?.trim()).toBe('qBittorrent')
    expect(active.querySelector('nuxy-icon')).toBeNull()
  })

  it('falls back to the name for a parent without an icon', async () => {
    const root = await mount([{ name: 'Beaver' }, { name: 'Downloads' }])
    const parent = root.querySelector('.nuxy-shell-omni-bar__tool-name--parent')!
    expect(parent.querySelector('nuxy-icon')).toBeNull()
    expect(parent.textContent?.trim()).toBe('Beaver')
  })

  it('falls back to the name when the parent icon is the omnibar search icon', async () => {
    const root = await mount([{ name: 'ANGRYsearch', icon: 'search' }, { name: 'Downloads' }])
    const parent = root.querySelector('.nuxy-shell-omni-bar__tool-name--parent')!
    expect(parent.querySelector('nuxy-icon')).toBeNull()
    expect(parent.textContent?.trim()).toBe('ANGRYsearch')
  })
})
