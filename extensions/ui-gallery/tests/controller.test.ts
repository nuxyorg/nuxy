// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ShellAction } from '@nuxyorg/core'
import { UiGalleryController } from '../controller.ts'
import { CATALOG } from '../utils/catalog.ts'

function depth(action: ShellAction): number {
  return action.children?.length ? 1 + Math.max(...action.children.map(depth)) : 0
}

function menu(c: UiGalleryController): ShellAction[] {
  return c.getKeyActions().filter((a) => a.showInMenu)
}

describe('UiGalleryController', () => {
  let c: UiGalleryController
  const toast = vi.fn()

  beforeEach(() => {
    toast.mockClear()
    ;(window as unknown as { UI: unknown }).UI = { toast }
    ;(window as unknown as { core: unknown }).core = { shell: { refreshShellActions: vi.fn() } }
    c = new UiGalleryController(() => {})
  })

  it('starts on the first catalog entry', () => {
    expect(c.active?.id).toBe(CATALOG[0].id)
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
    expect(c.state.activeIndex).toBe(CATALOG.length - 1)
  })

  it('binds arrow keys for navigation', () => {
    const keys = c.getKeyActions().map((a) => a.key)
    expect(keys).toContain('ArrowUp')
    expect(keys).toContain('ArrowDown')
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
    expect(c.active?.category).toBe(last.label)
  })

  it('toggles checked state of a nested radio option', () => {
    const find = (list: ShellAction[], id: string): ShellAction | undefined => {
      for (const a of list) {
        if (a.id === id) return a
        const hit = a.children && find(a.children, id)
        if (hit) return hit
      }
      return undefined
    }
    find(menu(c), 'ui-gallery-radio-b')!.handler!()
    expect(find(menu(c), 'ui-gallery-radio-b')!.checked).toBe(true)
    expect(find(menu(c), 'ui-gallery-radio-a')!.checked).toBe(false)
  })

  it('shows a toast from the menu', () => {
    menu(c).find((a) => a.id === 'ui-gallery-toast-success')!.handler!()
    expect(toast).toHaveBeenCalledWith(expect.any(String), { type: 'success' })
  })
})
