// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import { NuxyShellOmniBarElement } from '../nuxy-shell-omni-bar.ts'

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

describe('nuxy-shell-omni-bar tool screens', () => {
  async function mount(path: NuxyShellOmniBarElement['toolPath']) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(html`<nuxy-shell-omni-bar></nuxy-shell-omni-bar>`, container)
    const bar = container.querySelector('nuxy-shell-omni-bar') as NuxyShellOmniBarElement
    bar.toolPath = path
    await bar.updateComplete
    return bar.shadowRoot!
  }

  it('keeps the tool as its name when an inner screen follows, the screen last', async () => {
    const root = await mount([
      { name: 'Disk Usage', icon: 'hard-drive' },
      { name: 'Largest Files', screen: true },
    ])
    const names = [...root.querySelectorAll('.nuxy-shell-omni-bar__tool-name')]
    expect(names.map((n) => n.textContent?.trim())).toEqual(['Disk Usage', 'Largest Files'])
    expect(names[0].querySelector('nuxy-icon')).toBeNull()
    expect(names[0].classList.contains('nuxy-shell-omni-bar__tool-name--parent')).toBe(true)
    expect(names[1].classList.contains('nuxy-shell-omni-bar__tool-name--parent')).toBe(false)
    expect(root.querySelectorAll('.nuxy-shell-omni-bar__sep')).toHaveLength(3)
  })

  it('still shows a parent tool as its icon before the active tool and its screen', async () => {
    const root = await mount([
      { name: 'Nyaa Search', icon: 'play' },
      { name: 'qBittorrent', icon: 'download' },
      { name: 'Add Torrent', screen: true },
    ])
    const names = [...root.querySelectorAll('.nuxy-shell-omni-bar__tool-name')]
    expect(names[0].querySelector('nuxy-icon')?.getAttribute('name')).toBe('play')
    expect(names[1].textContent?.trim()).toBe('qBittorrent')
    expect(names[2].textContent?.trim()).toBe('Add Torrent')
  })
})

describe('nuxy-shell-omni-bar long queries', () => {
  async function mountBar() {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(html`<nuxy-shell-omni-bar></nuxy-shell-omni-bar>`, container)
    const bar = container.querySelector('nuxy-shell-omni-bar') as NuxyShellOmniBarElement
    await bar.updateComplete
    return bar
  }

  it('uses a one-row textarea so long text wraps onto more lines', async () => {
    const bar = await mountBar()
    const field = bar.nativeInput!
    expect(field).toBeInstanceOf(HTMLTextAreaElement)
    expect(field.classList.contains('nuxy-shell-omni-bar__input')).toBe(true)
    expect(field.getAttribute('rows')).toBe('1')
  })

  it('keeps Enter from inserting a newline, after listeners saw it', async () => {
    const bar = await mountBar()
    let seenPrevented: boolean | null = null
    bar.addEventListener('nuxy-omni-keydown', (e) => {
      seenPrevented = (e as CustomEvent<{ nativeEvent: KeyboardEvent }>).detail.nativeEvent
        .defaultPrevented
    })
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    bar.nativeInput!.dispatchEvent(enter)
    expect(seenPrevented).toBe(false)
    expect(enter.defaultPrevented).toBe(true)
  })

  it('turns line breaks into spaces so the query stays one logical line', async () => {
    const bar = await mountBar()
    const values: string[] = []
    bar.addEventListener('nuxy-omni-input', (e) => {
      values.push((e as CustomEvent<{ value: string }>).detail.value)
    })
    const field = bar.nativeInput!
    field.value = 'first line\nsecond\r\nthird'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(values).toEqual(['first line second third'])
    expect(field.value).toBe('first line second third')
  })

  it('snaps to a taller tier once the text outgrows one row, and back when cleared', async () => {
    const bar = await mountBar()
    const field = bar.nativeInput!
    Object.defineProperty(field, 'clientWidth', { configurable: true, get: () => 120 })
    Object.defineProperty(field, 'scrollHeight', { configurable: true, get: () => 40 })
    expect(bar.hasAttribute('multiline')).toBe(false)
    expect(field.wrap).toBe('off')

    field.value = 'a long question for a chat model that will not fit'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(bar.hasAttribute('multiline')).toBe(true)
    expect(field.wrap).toBe('soft')
    expect(parseFloat(field.style.height)).toBeGreaterThan(0)

    field.value = ''
    field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(bar.hasAttribute('multiline')).toBe(false)
    expect(field.wrap).toBe('off')
    expect(field.style.height).toBe('')
  })

  it('never sizes its width from the text', () => {
    // field-sizing: content sized the width to the text too, so each new
    // letter briefly wrapped onto a second line until flex widened it again.
    const sheets = NuxyShellOmniBarElement.elementStyles
    const cssText = sheets.map((s) => ('cssText' in s ? s.cssText : '')).join('\n')
    expect(cssText).not.toContain('field-sizing')
  })
})

describe('nuxy-shell-omni-bar multiline look', () => {
  const cssText = NuxyShellOmniBarElement.elementStyles
    .map((s) => ('cssText' in s ? s.cssText : ''))
    .join('\n')
  /** Declarations of the first rule whose selector is exactly `selector`. */
  const rule = (selector: string): string => {
    const start = cssText.indexOf(`${selector} {`)
    expect(start, `rule for ${selector}`).toBeGreaterThan(-1)
    const open = cssText.indexOf('{', start)
    return cssText.slice(open + 1, cssText.indexOf('}', open))
  }

  it('keeps the icon and tool path on the first line instead of centring them', () => {
    expect(rule(':host([multiline])')).toMatch(/align-items:\s*flex-start/)
    expect(cssText).toMatch(/height:\s*var\(--omni-line\)/)
  })

  it('uses a thin themed scrollbar, not the native one', () => {
    const input = rule('.nuxy-shell-omni-bar__input')
    expect(input).toMatch(/scrollbar-width:\s*thin/)
    expect(input).toMatch(/scrollbar-color:/)
  })

  it('fades the clipped edges when the text scrolls', () => {
    expect(cssText).toMatch(/:host\(\[scroll-top\]\)[\s\S]*mask-image/)
  })
})
