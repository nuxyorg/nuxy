// @vitest-environment happy-dom
/* cspell:ignore prefs unhides İstanbul */

import { describe, it, expect, vi } from 'vitest'
import { render } from '@nuxyorg/core'
import { renderGlanceRow, renderListRow } from '../home-rows.ts'
import type { ListItem } from '../types.ts'

function mount(template: unknown): HTMLDivElement {
  const host = document.createElement('div')
  render(template, host)
  return host
}

describe('home rows', () => {
  it('renders a category header with subtitle, count tag and expand state', () => {
    const onClick = vi.fn()
    const item: ListItem = {
      id: 'category:media',
      kind: 'category',
      category: 'media',
      title: 'Media',
      subtitle: 'Nyaa, Stremio, qBittorrent +3',
      icon: 'video',
      count: 6,
      expanded: false,
    }
    const host = mount(renderListRow(item, { active: true, hiddenLabel: 'hidden', onClick }))
    const row = host.querySelector('nuxy-list-item')!
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(row.getAttribute('aria-selected')).toBe('true')
    expect(row.textContent).toContain('Media')
    expect(row.textContent).toContain('Nyaa, Stremio, qBittorrent +3')
    expect(host.querySelector('nuxy-tag')!.textContent).toBe('6')
    expect(host.querySelector('nuxy-icon[name="chevron-down"]')).not.toBeNull()
    ;(row as HTMLElement).click()
    expect(onClick).toHaveBeenCalledWith(item)
  })

  it('indents tool rows of an open category and tags hidden tools', () => {
    const host = mount(
      renderListRow(
        { id: 'power', title: 'Power', isTool: true, indent: true, hiddenFromHome: true },
        { active: false, hiddenLabel: 'hidden', onClick: vi.fn() }
      )
    )
    const row = host.querySelector('nuxy-list-item')!
    expect(row.className).toContain('nuxy-shell-row--indent')
    expect(row.className).toContain('nuxy-shell-row--hidden')
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    expect(host.querySelector('nuxy-tag')!.textContent).toBe('hidden')
  })

  it('renders glance segments joined by a separator; clicking runs that segment', () => {
    const onSegment = vi.fn()
    const segments: ListItem[] = [
      { id: 'a', title: '14:32', providerId: 'clock' },
      { id: 'b', title: '18°', providerId: 'weather' },
    ]
    const host = mount(
      renderGlanceRow(
        { id: 'home:glance', kind: 'glance', title: '14:32 · 18°', segments },
        { active: true, currentSegment: 1, onSegment }
      )
    )
    const spans = host.querySelectorAll('.nuxy-shell-glance__segment')
    expect([...spans].map((s) => s.textContent)).toEqual(['14:32', '18°'])
    expect(host.querySelectorAll('.nuxy-shell-glance__sep')).toHaveLength(1)
    expect(spans[1].hasAttribute('data-current')).toBe(true)
    expect(host.querySelector('.nuxy-shell-glance')!.hasAttribute('data-active')).toBe(true)
    ;(spans[1] as HTMLElement).click()
    expect(onSegment).toHaveBeenCalledWith(segments[1])
  })
})
