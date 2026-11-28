// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import './nuxy-tile.ts'
import { NuxyTileElement, NuxyTilePanelElement } from './nuxy-tile.ts'

const tileStyles = (): string => String((NuxyTileElement.styles as { cssText: string }).cssText)
const panelStyles = (): string =>
  String((NuxyTilePanelElement.styles as { cssText: string }).cssText)

async function mountTile(attrs: Partial<NuxyTileElement>): Promise<NuxyTileElement> {
  const el = document.createElement('nuxy-tile') as NuxyTileElement
  Object.assign(el, attrs)
  document.body.replaceChildren(el)
  await el.updateComplete
  return el
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-tile', () => {
  it('renders icon, label and sublabel', async () => {
    const el = await mountTile({ icon: 'wifi', label: 'Wi-Fi', sublabel: 'Home' })
    const root = el.shadowRoot!
    expect(root.querySelector('.nuxy-tile__icon nuxy-icon')?.getAttribute('name')).toBe('wifi')
    expect(root.querySelector('.nuxy-tile__label')?.textContent).toContain('Wi-Fi')
    expect(root.querySelector('.nuxy-tile__sublabel')?.textContent).toContain('Home')
  })

  it('omits the sublabel line when empty', async () => {
    const el = await mountTile({ icon: 'wifi', label: 'Wi-Fi' })
    expect(el.shadowRoot!.querySelector('.nuxy-tile__sublabel')).toBeNull()
  })

  it('shows a chevron only when it has a menu, and reports the expanded state', async () => {
    const plain = await mountTile({ icon: 'moon', label: 'Night' })
    expect(plain.shadowRoot!.querySelector('.nuxy-tile__chevron')).toBeNull()
    expect(plain.shadowRoot!.querySelector('[role="button"]')?.hasAttribute('aria-expanded')).toBe(
      false
    )

    const el = await mountTile({ icon: 'wifi', label: 'Wi-Fi', menu: true })
    const button = el.shadowRoot!.querySelector('[role="button"]')!
    expect(el.shadowRoot!.querySelector('.nuxy-tile__chevron nuxy-icon')).not.toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    el.expanded = true
    await el.updateComplete
    expect(button.getAttribute('aria-expanded')).toBe('true')
  })

  it('reflects on / active / dimmed as attributes for styling', async () => {
    const el = await mountTile({ icon: 'wifi', label: 'Wi-Fi', on: true, active: true })
    expect(el.hasAttribute('on')).toBe(true)
    expect(el.hasAttribute('active')).toBe(true)
    expect(el.shadowRoot!.querySelector('[role="button"]')?.getAttribute('aria-pressed')).toBe(
      'true'
    )
    el.dimmed = true
    await el.updateComplete
    expect(el.hasAttribute('dimmed')).toBe(true)
  })

  it('shimmers the label while busy, keeping a single line', async () => {
    const el = await mountTile({ icon: 'wifi', label: 'Wi-Fi', busy: true })
    const shimmer = el.shadowRoot!.querySelector('.nuxy-tile__label nuxy-shimmer-text')
    expect(shimmer?.getAttribute('text')).toBe('Wi-Fi')
  })

  it('scrolls a truncated label (marquee) on hover and on keyboard focus', async () => {
    const el = await mountTile({ icon: 'lock', label: 'Automatic screen lock', sublabel: 'Off' })
    const label = () =>
      el.shadowRoot!.querySelector('.nuxy-tile__label nuxy-truncate') as HTMLElement & {
        active: boolean
      }
    expect(label()).not.toBeNull()
    expect(label().active).toBeFalsy()

    el.shadowRoot!.querySelector('.nuxy-tile')!.dispatchEvent(new Event('pointerenter'))
    await el.updateComplete
    expect(label().active).toBe(true)
    el.shadowRoot!.querySelector('.nuxy-tile')!.dispatchEvent(new Event('pointerleave'))
    await el.updateComplete
    expect(label().active).toBe(false)

    el.active = true
    await el.updateComplete
    expect(label().active).toBe(true)
  })

  it('has no label line when it has no label (slider rows)', async () => {
    const el = await mountTile({ icon: 'volume' })
    expect(el.shadowRoot!.querySelector('.nuxy-tile__label')).toBeNull()
  })

  it('renders slotted content (e.g. a slider) in the body', async () => {
    const el = await mountTile({ icon: 'volume', label: 'Speakers' })
    expect(el.shadowRoot!.querySelector('.nuxy-tile__body slot:not([name])')).not.toBeNull()
  })

  it('styles: on uses the accent, dimmed fades with motion tokens', () => {
    const css = tileStyles()
    const on = css.match(/:host\(\[on\]\) \.nuxy-tile__icon\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(on).toContain('var(--control-accent)')
    // The whole tile is lightly tinted, so on / off reads at a glance.
    const tile = css.match(/:host\(\[on\]\) \.nuxy-tile\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(tile).toMatch(/background:\s*color-mix\(in srgb, var\(--control-accent\)/)
    const dimmed = css.match(/:host\(\[dimmed\]\)\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(dimmed).toContain('opacity')
    expect(css).toMatch(/transition:[^;]*var\(--motion-duration-[a-z]+\)/)
  })
})

describe('nuxy-tile-panel', () => {
  it('renders a header with icon and label, and the body slot', async () => {
    const el = document.createElement('nuxy-tile-panel') as NuxyTilePanelElement
    el.icon = 'wifi'
    el.label = 'Wi-Fi'
    document.body.replaceChildren(el)
    await el.updateComplete
    const root = el.shadowRoot!
    expect(root.querySelector('.nuxy-tile-panel__header nuxy-icon')?.getAttribute('name')).toBe(
      'wifi'
    )
    expect(root.querySelector('.nuxy-tile-panel__label')?.textContent).toContain('Wi-Fi')
    expect(root.querySelector('.nuxy-tile-panel__body slot')).not.toBeNull()
    expect(root.querySelector('nuxy-spinner')).toBeNull()
    el.busy = true
    await el.updateComplete
    expect(root.querySelector('nuxy-spinner')).not.toBeNull()
  })

  it('enters with a motion-token animation', () => {
    expect(panelStyles()).toMatch(/animation:[^;]*var\(--motion-duration-[a-z]+\)/)
    expect(panelStyles()).toContain('--motion-distance')
  })
})
