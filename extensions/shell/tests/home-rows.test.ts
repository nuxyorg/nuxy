// @vitest-environment happy-dom
/* cspell:ignore prefs unhides İstanbul */

import { describe, it, expect, vi } from 'vitest'
import { render } from '@nuxyorg/core'
import { renderListRow } from '../home-rows.ts'
import type { ListItem } from '../types.ts'

function mount(template: unknown): HTMLDivElement {
  const host = document.createElement('div')
  render(template, host)
  return host
}

describe('home rows', () => {
  it('renders a tool row with subtitle; clicking calls onClick', () => {
    const onClick = vi.fn()
    const item: ListItem = {
      id: 'notes',
      title: 'Notes',
      subtitle: 'com.nuxy.notes',
      icon: 'note',
      isTool: true,
      kind: 'tool',
    }
    const host = mount(renderListRow(item, { active: true, hiddenLabel: 'hidden', onClick }))
    const row = host.querySelector('nuxy-list-item')!
    expect(row.getAttribute('aria-selected')).toBe('true')
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    expect(row.textContent).toContain('Notes')
    expect(row.textContent).toContain('com.nuxy.notes')
    expect(host.querySelector('nuxy-icon[name^="chevron"]')).toBeNull()
    ;(row as HTMLElement).click()
    expect(onClick).toHaveBeenCalledWith(item)
  })

  it('tags tools hidden from home', () => {
    const host = mount(
      renderListRow(
        { id: 'power', title: 'Power', isTool: true, hiddenFromHome: true },
        { active: false, hiddenLabel: 'hidden', onClick: vi.fn() }
      )
    )
    const row = host.querySelector('nuxy-list-item')!
    expect(row.className).toContain('nuxy-shell-row--hidden')
    expect(host.querySelector('nuxy-tag')!.textContent).toBe('hidden')
  })

  it('renders a category row with subtitle and count tag', () => {
    const onClick = vi.fn()
    const item: ListItem = {
      id: 'category:system',
      kind: 'category',
      category: 'system',
      homeSection: 'categories',
      title: 'System',
      subtitle: 'Packages, Power',
      icon: 'settings',
      count: 2,
    }
    const host = mount(renderListRow(item, { active: false, hiddenLabel: 'hidden', onClick }))
    const row = host.querySelector('nuxy-list-item')!
    expect(row.getAttribute('data-kind')).toBe('category')
    expect(row.textContent).toContain('System')
    expect(row.textContent).toContain('Packages, Power')
    expect(host.querySelector('nuxy-tag')!.textContent).toBe('2')
    expect(host.querySelector('nuxy-icon[name^="chevron"]')).toBeNull()
    ;(row as HTMLElement).click()
    expect(onClick).toHaveBeenCalledWith(item)
  })
})
