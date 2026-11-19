// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ShellAction } from '@nuxyorg/core'
import { flattenTranslations } from '@nuxyorg/core'
import { UiGalleryController } from '../controller.ts'
import { CATALOG } from '../utils/catalog.ts'
import en from '../locales/en.json'

/** Every translated string is wrapped, so a hardcoded label stands out. */
const MARKED = Object.fromEntries(
  Object.entries(flattenTranslations(en)).map(([k, v]) => [k, `⟦${v}⟧`])
)

function depth(action: ShellAction): number {
  return action.children?.length ? 1 + Math.max(...action.children.map(depth)) : 0
}

function menu(c: UiGalleryController): ShellAction[] {
  return c.getKeyActions().filter((a) => a.showInMenu)
}

function walk(list: ShellAction[]): ShellAction[] {
  return list.flatMap((a) => [a, ...walk(a.children ?? [])])
}

function find(list: ShellAction[], id: string): ShellAction | undefined {
  return walk(list).find((a) => a.id === id)
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('UiGalleryController', () => {
  let c: UiGalleryController
  const toast = vi.fn()

  beforeEach(async () => {
    toast.mockClear()
    ;(window as unknown as { UI: unknown }).UI = { toast }
    ;(window as unknown as { core: unknown }).core = {
      shell: { refreshShellActions: vi.fn(), setSearchPlaceholder: vi.fn() },
      ipc: {
        invoke: vi.fn(async () => ({
          success: true,
          data: { locale: 'en', dir: 'ltr', translations: MARKED },
        })),
      },
      events: { on: vi.fn(() => () => {}) },
    }
    c = new UiGalleryController(() => {})
    await flush()
  })

  afterEach(() => {
    c.t.destroy()
  })

  const visible = () => CATALOG.filter((e) => !e.deprecated)

  it('starts on the first non-deprecated entry, deprecated ones hidden', () => {
    expect(c.active?.id).toBe(visible()[0].id)
    expect(c.filtered).toEqual(visible())
  })

  it('shows deprecated entries after toggling "Show deprecated"', () => {
    const item = find(menu(c), 'ui-gallery-show-deprecated')!
    expect(item.checked).toBe(false)
    item.handler!()
    expect(c.filtered).toEqual(CATALOG)
    expect(find(menu(c), 'ui-gallery-show-deprecated')!.checked).toBe(true)
  })

  it('groups the visible entries by category', () => {
    expect(c.groups.flatMap((g) => g.entries)).toEqual(c.filtered)
  })

  it('filters on query and resets the selection to the first match', () => {
    c.move(3)
    c.setQuery('switch')
    expect(c.filtered.map((e) => e.tag)).toEqual(['nuxy-switch'])
    expect(c.state.activeIndex).toBe(0)
  })

  it('moves the selection within bounds', () => {
    c.move(-1)
    expect(c.state.activeIndex).toBe(0)
    c.move(1)
    expect(c.state.activeIndex).toBe(1)
    c.move(10_000)
    expect(c.state.activeIndex).toBe(c.filtered.length - 1)
  })

  it('binds arrow keys for navigation', () => {
    const keys = c.getKeyActions().map((a) => a.key)
    expect(keys).toContain('ArrowUp')
    expect(keys).toContain('ArrowDown')
  })

  it('takes every key action and menu label from the locale files', () => {
    const labels = walk(c.getKeyActions())
      .map((a) => a.label)
      .filter(Boolean)
    expect(labels.length).toBeGreaterThan(10)
    for (const l of labels) expect(l, l).toMatch(/^⟦.*⟧$/)
  })

  it('translates category names', () => {
    expect(c.categoryLabel('Inputs')).toBe('⟦Inputs⟧')
    expect(c.categoryLabel('Data display')).toBe('⟦Data display⟧')
  })

  it('offers a Ctrl+K menu nested at least three submenus deep', () => {
    expect(Math.max(...menu(c).map(depth))).toBeGreaterThanOrEqual(3)
  })

  it('offers a long submenu for scroll testing', () => {
    const counts = menu(c).map((a) => a.children?.length ?? 0)
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(20)
  })

  it('jumps to a category from the menu', () => {
    const jump = menu(c).find((a) => a.id === 'ui-gallery-jump')!
    const last = jump.children!.at(-1)!
    last.handler!()
    expect(c.active?.category).toBe(c.groups.at(-1)!.category)
  })

  it('toggles checked state of a nested radio option', () => {
    find(menu(c), 'ui-gallery-radio-b')!.handler!()
    expect(find(menu(c), 'ui-gallery-radio-b')!.checked).toBe(true)
    expect(find(menu(c), 'ui-gallery-radio-a')!.checked).toBe(false)
  })

  it('shows a translated toast from the menu', () => {
    menu(c).find((a) => a.id === 'ui-gallery-toast-success')!.handler!()
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^⟦.*⟧$/), { type: 'success' })
  })
})
