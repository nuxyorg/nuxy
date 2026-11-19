// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, html } from '@nuxyorg/core'
import '../nuxy-command-palette.ts'
import type { NuxyCommandPaletteElement } from '../nuxy-command-palette.ts'
import type { ShellAction } from '@nuxyorg/core'

function press(el: HTMLElement, key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

function panels(palette: NuxyCommandPaletteElement): HTMLElement[] {
  return [...palette.shadowRoot!.querySelectorAll<HTMLElement>('.nuxy-command-palette__panel')]
}

function topPanel(palette: NuxyCommandPaletteElement): HTMLElement {
  return panels(palette).at(-1)!
}

describe('nuxy-command-palette submenu navigation', () => {
  let parent: HTMLDivElement
  let palette: NuxyCommandPaletteElement
  let actions: ShellAction[]

  beforeEach(async () => {
    parent = document.createElement('div')
    document.body.replaceChildren(parent)

    actions = [
      { id: 'a', label: 'Alpha', handler: vi.fn() },
      {
        id: 'b',
        label: 'Beta',
        handler: vi.fn(),
        children: [
          { id: 'b1', label: 'Beta One', handler: vi.fn() },
          { id: 'b2', label: 'Beta Two', handler: vi.fn() },
        ],
      },
      { id: 'c', label: 'Gamma', handler: vi.fn() },
    ]

    render(html`<nuxy-command-palette></nuxy-command-palette>`, parent)
    palette = parent.querySelector('nuxy-command-palette') as NuxyCommandPaletteElement
    await palette.updateComplete
    palette.translateFn = (k: string) => k
    palette.actions = actions
    await palette.updateComplete
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Escape inside a submenu returns to the parent menu without closing the palette', async () => {
    const onClose = vi.fn()
    palette.onClose = onClose

    press(palette, 'ArrowDown') // select "Beta"
    press(palette, 'ArrowRight') // open submenu
    await palette.updateComplete

    expect(palette.shadowRoot?.textContent).toContain('Beta One')

    press(palette, 'Escape')
    await palette.updateComplete

    expect(onClose).not.toHaveBeenCalled()
    expect(palette.shadowRoot?.textContent).toContain('Beta')
    expect(palette.shadowRoot?.textContent).toContain('Gamma')
  })

  it('Escape at the root menu closes the palette', async () => {
    const onClose = vi.fn()
    palette.onClose = onClose

    press(palette, 'Escape')

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('restores the same selected index when returning from a submenu via Escape', async () => {
    press(palette, 'ArrowDown') // index 1 ("Beta")
    await palette.updateComplete
    press(palette, 'ArrowRight') // open submenu, child index resets to 0
    await palette.updateComplete

    press(palette, 'ArrowDown') // move within submenu to index 1 ("Beta Two")
    await palette.updateComplete
    press(palette, 'Escape') // go back up
    await palette.updateComplete

    press(palette, 'Enter')
    await palette.updateComplete
    // "Beta" is a submenu parent with no handler — executing Enter at the
    // restored index should re-open its submenu rather than landing on "Alpha" or "Gamma".
    expect(palette.shadowRoot?.textContent).toContain('Beta One')
  })

  it('restores the same selected index when returning from a submenu via the back button', async () => {
    press(palette, 'ArrowDown') // index 1 ("Beta")
    press(palette, 'ArrowRight') // open submenu
    await palette.updateComplete

    const backButton = palette.shadowRoot?.querySelector(
      '.nuxy-command-palette__back'
    ) as HTMLButtonElement
    backButton.click()
    await palette.updateComplete

    press(palette, 'Enter')
    await palette.updateComplete

    // Selection should still be on "Beta" (index 1), so Enter re-opens its submenu.
    expect(palette.shadowRoot?.textContent).toContain('Beta One')
  })

  it('renders the back button with the arrow-left icon instead of a text glyph', async () => {
    press(palette, 'ArrowDown')
    press(palette, 'ArrowRight')
    await palette.updateComplete

    const backButton = palette.shadowRoot!.querySelector(
      '.nuxy-command-palette__back'
    ) as HTMLButtonElement
    expect(backButton.querySelector('nuxy-icon')?.getAttribute('name')).toBe('arrow-left')
    expect(backButton.textContent?.trim()).toBe('')
    expect(backButton.getAttribute('aria-label')).toBe('commandPalette.back')
  })

  it('renders submenu parents with a chevron-right icon instead of a text glyph', async () => {
    const items = palette.shadowRoot!.querySelectorAll('nuxy-list-item')
    const beta = items[1]
    expect(beta.querySelector('nuxy-icon')?.getAttribute('name')).toBe('chevron-right')
    expect(beta.textContent).not.toMatch(/[›>]/)
  })

  it('renders checked actions with a check icon instead of a text prefix', async () => {
    palette.actions = [
      { id: 'on', label: 'On', checked: true, handler: vi.fn() },
      { id: 'off', label: 'Off', checked: false, handler: vi.fn() },
    ]
    await palette.updateComplete
    const [on, off] = palette.shadowRoot!.querySelectorAll('nuxy-list-item')
    expect(on.querySelector('nuxy-icon[name="check"]')).not.toBeNull()
    expect(off.querySelector('nuxy-icon[name="check"]')).toBeNull()
    expect(on.textContent).not.toContain('✓')
  })

  it('separates breadcrumb segments with chevron icons instead of a text glyph', async () => {
    palette.actions = [
      {
        id: 'p',
        label: 'Parent',
        children: [{ id: 'q', label: 'Child', children: [{ id: 'r', label: 'Leaf' }] }],
      },
    ]
    await palette.updateComplete
    press(palette, 'ArrowRight')
    await palette.updateComplete
    press(palette, 'ArrowRight')
    await palette.updateComplete
    const path = topPanel(palette).querySelector('.nuxy-command-palette__breadcrumb-path')!
    expect(path.textContent).toContain('Parent')
    expect(path.textContent).toContain('Child')
    expect(path.textContent).not.toContain('›')
    expect(path.querySelectorAll('nuxy-icon[name="chevron-right"]')).toHaveLength(1)
  })

  it('does not render the (empty) breadcrumb row at the root menu', async () => {
    expect(palette.shadowRoot!.querySelector('.nuxy-command-palette__breadcrumb')).toBeNull()
    press(palette, 'ArrowDown')
    press(palette, 'ArrowRight')
    await palette.updateComplete
    expect(palette.shadowRoot!.querySelector('.nuxy-command-palette__breadcrumb')).not.toBeNull()
  })

  it('opens a submenu as a separate panel stacked over the parent, offset by depth', async () => {
    press(palette, 'ArrowDown') // "Beta"
    press(palette, 'ArrowRight')
    await palette.updateComplete

    const [root, sub] = panels(palette)
    expect(panels(palette)).toHaveLength(2)
    expect(root.classList.contains('nuxy-command-palette__panel--behind')).toBe(true)
    expect(sub.classList.contains('nuxy-command-palette__panel--behind')).toBe(false)
    expect(sub.style.getPropertyValue('--nuxy-command-palette-depth')).toBe('1')
    expect(sub.textContent).toContain('Beta One')
    expect(sub.textContent).not.toContain('Gamma')
    // The parent keeps showing its own list with "Beta" still highlighted.
    expect(root.querySelector('nuxy-list')?.getAttribute('active-index')).toBe('1')
    expect(root.textContent).toContain('Gamma')
  })

  it('keeps the parent list element and its highlight untouched across open/back (no slide)', async () => {
    press(palette, 'ArrowDown') // "Beta"
    await palette.updateComplete
    const rootList = panels(palette)[0].querySelector('nuxy-list')!

    press(palette, 'ArrowRight')
    await palette.updateComplete
    expect(panels(palette)[0].querySelector('nuxy-list')).toBe(rootList)
    expect(rootList.getAttribute('active-index')).toBe('1')

    press(palette, 'ArrowDown') // "Beta Two" in the submenu
    press(palette, 'Escape')
    await palette.updateComplete

    expect(panels(palette)).toHaveLength(1)
    expect(panels(palette)[0].querySelector('nuxy-list')).toBe(rootList)
    expect(rootList.getAttribute('active-index')).toBe('1')
  })

  it('restores the parent filter query when going back', async () => {
    const input = () =>
      topPanel(palette).querySelector('.nuxy-command-palette__input') as HTMLInputElement
    input().value = 'be'
    input().dispatchEvent(new Event('input'))
    await palette.updateComplete
    press(palette, 'ArrowRight') // "Beta" is the only match
    await palette.updateComplete
    expect(input().value).toBe('')

    press(palette, 'Escape')
    await palette.updateComplete
    expect(input().value).toBe('be')
    expect(topPanel(palette).textContent).not.toContain('Gamma')
  })

  it('clicking a parent panel goes back to that level', async () => {
    press(palette, 'ArrowDown')
    press(palette, 'ArrowRight')
    await palette.updateComplete

    panels(palette)[0].click()
    await palette.updateComplete

    expect(panels(palette)).toHaveLength(1)
  })
})

describe('nuxy-command-palette deep menus', () => {
  let palette: NuxyCommandPaletteElement

  const leaf = (id: string) => ({ id, label: id, handler: vi.fn() })
  const deep: ShellAction[] = [
    {
      id: 'l1',
      label: 'Nested menu',
      children: [
        {
          id: 'l2',
          label: 'Level 2 · Deeper',
          children: [
            {
              id: 'l3',
              label: 'Level 3',
              children: [{ id: 'l4', label: 'Level 4', children: [leaf('x')] }],
            },
          ],
        },
      ],
    },
  ]

  beforeEach(async () => {
    const parent = document.createElement('div')
    document.body.replaceChildren(parent)
    render(html`<nuxy-command-palette></nuxy-command-palette>`, parent)
    palette = parent.querySelector('nuxy-command-palette') as NuxyCommandPaletteElement
    await palette.updateComplete
    palette.translateFn = (k: string) => k
    palette.actions = deep
    await palette.updateComplete
    for (let i = 0; i < 4; i++) {
      press(palette, 'ArrowRight')
      await palette.updateComplete
    }
  })

  it('keeps one panel per level; every parent is an empty, inert strip', () => {
    const all = panels(palette)
    expect(all).toHaveLength(5)
    const parents = all.slice(0, -1)
    for (const p of parents) {
      expect(p.classList.contains('nuxy-command-palette__panel--behind')).toBe(true)
      expect(p.hasAttribute('inert')).toBe(true)
    }
    expect(topPanel(palette).hasAttribute('inert')).toBe(false)
  })

  it('hides parent content with CSS so only the strip edge shows', () => {
    const cssText = String(
      (customElements.get('nuxy-command-palette') as unknown as { styles: { cssText: string } })
        .styles.cssText
    )
    expect(cssText).toMatch(
      /\.nuxy-command-palette__panel--behind\s*>\s*\*\s*\{[^}]*visibility:\s*hidden/
    )
  })

  it('collapses a deep breadcrumb to … plus the last two labels', () => {
    const path = topPanel(palette).querySelector('.nuxy-command-palette__breadcrumb-path')!
    const parts = [...path.querySelectorAll(':scope > span')].map((s) => s.textContent?.trim())
    expect(parts).toEqual(['…', 'Level 3', 'Level 4'])
    expect(path.getAttribute('title')).toBe('Nested menu › Level 2 · Deeper › Level 3 › Level 4')
  })

  it('keeps a short breadcrumb whole', async () => {
    press(palette, 'Escape')
    press(palette, 'Escape')
    await palette.updateComplete
    const path = topPanel(palette).querySelector('.nuxy-command-palette__breadcrumb-path')!
    const parts = [...path.querySelectorAll(':scope > span')].map((s) => s.textContent?.trim())
    expect(parts).toEqual(['Nested menu', 'Level 2 · Deeper'])
  })
})
