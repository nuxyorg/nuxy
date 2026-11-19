// @vitest-environment happy-dom

/**
 * Regression guard: UI chrome (arrows, chevrons, checks, +/−, toolbar buttons) must
 * render <nuxy-icon> from the icon pack, never typed text glyphs like › ▾ ✓ → − 🔗.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import type { LitElement } from 'lit'
import './SelectBox/nuxy-select-option.ts'
import './SelectBox/nuxy-select-trigger.ts'
import './NumberInput/nuxy-number-input.ts'
import './CompareCard/nuxy-compare-card.ts'
import './ConversionCard/nuxy-conversion-card.ts'
import './Table/nuxy-table.ts'
import './MarkdownEditor/nuxy-markdown-editor.ts'

const GLYPHS = /[›‹▾▸▶▼✓✔×✕→←↑↓−⊞•—🔗]/u

async function mount<T extends LitElement>(
  tag: string,
  init: (el: T) => void = () => {}
): Promise<ParentNode> {
  const el = document.createElement(tag) as T
  init(el)
  document.body.appendChild(el)
  await el.updateComplete
  return el.shadowRoot ?? el
}

function iconNames(root: ParentNode, selector = 'nuxy-icon'): string[] {
  return [...root.querySelectorAll(selector)].map((i) => i.getAttribute('name') ?? '')
}

beforeEach(() => {
  document.body.replaceChildren()
})

describe('ui-default components use icons instead of text glyphs', () => {
  it('nuxy-select-option: selected check', async () => {
    const root = await mount<LitElement & { label: string; selected: boolean }>(
      'nuxy-select-option',
      (el) => {
        el.label = 'Alpha'
        el.selected = true
      }
    )
    const check = root.querySelector('.nuxy-select-box__option-check')!
    expect(iconNames(check)).toEqual(['check'])
    expect(check.textContent).not.toMatch(GLYPHS)
  })

  it('nuxy-select-trigger: chevron', async () => {
    const root = await mount<LitElement & { label: string }>('nuxy-select-trigger', (el) => {
      el.label = 'Dark'
    })
    const chevron = root.querySelector('.nuxy-select-box__chevron')!
    expect(iconNames(chevron)).toEqual(['chevron-down'])
    expect(chevron.textContent).not.toMatch(GLYPHS)
  })

  it('nuxy-number-input: decrease / increase buttons', async () => {
    const root = await mount('nuxy-number-input')
    const buttons = [...root.querySelectorAll('.nuxy-number-input__btn')]
    expect(buttons.map((b) => iconNames(b)[0])).toEqual(['minus', 'plus'])
    for (const b of buttons) expect(b.textContent?.trim()).toBe('')
  })

  it('nuxy-compare-card: arrow', async () => {
    const root = await mount<LitElement & { meta: unknown }>('nuxy-compare-card', (el) => {
      el.meta = { left: { text: 'a', badge: 'A' }, right: { text: 'b', badge: 'B' } }
    })
    const arrow = root.querySelector('.nuxy-compare-arrow')!
    expect(iconNames(arrow)).toEqual(['arrow-right'])
    expect(arrow.textContent).not.toMatch(GLYPHS)
  })

  it('nuxy-conversion-card: arrow', async () => {
    const root = await mount('nuxy-conversion-card')
    const arrow = root.querySelector('.nuxy-conversion-card__arrow')!
    expect(iconNames(arrow)).toEqual(['arrow-right'])
    expect(arrow.textContent).not.toMatch(GLYPHS)
  })

  it('nuxy-stat: change direction', async () => {
    const up = await mount('nuxy-stat', (el) => el.setAttribute('change', '5'))
    expect(iconNames(up)).toEqual(['arrow-up'])
    expect(up.querySelector('.nuxy-stat__help')!.textContent).not.toMatch(GLYPHS)
    const down = await mount('nuxy-stat', (el) => el.setAttribute('change', '-5'))
    expect(iconNames(down)).toEqual(['arrow-down'])
  })

  it('nuxy-markdown-editor: toolbar has no emoji / glyph buttons', async () => {
    const root = await mount('nuxy-markdown-editor')
    const buttons = [...root.querySelectorAll('.nuxy-md-editor__btn')]
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) expect(b.textContent).not.toMatch(GLYPHS)
    expect(iconNames(root)).toEqual(
      expect.arrayContaining(['link', 'list', 'list-ordered', 'grid', 'minus'])
    )
  })
})
