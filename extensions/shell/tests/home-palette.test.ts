/* cspell:ignore prefs unhides */
import { describe, it, expect, vi } from 'vitest'
import { buildHomePaletteActions, type HomePaletteContext } from '../utils/home-palette.ts'
import type { ListItem } from '../types.ts'

const t = (key: string) => key

const toolItem = (over: Partial<ListItem> = {}): ListItem => ({
  id: 'notes',
  title: 'Notes',
  isTool: true,
  kind: 'tool',
  homeSection: 'category',
  ...over,
})

const ctx = (over: Partial<HomePaletteContext> = {}): HomePaletteContext => ({
  item: toolItem(),
  prefs: { pinned: [], hidden: [] },
  hasSettings: false,
  t,
  onChange: vi.fn(),
  openSettings: vi.fn(),
  ...over,
})

const ids = (c: HomePaletteContext) => buildHomePaletteActions(c).map((a) => a.id)

describe('buildHomePaletteActions', () => {
  it('returns nothing without a selected tool row', () => {
    expect(ids(ctx({ item: null }))).toEqual([])
    expect(ids(ctx({ item: { id: 'category:media', title: 'Media', kind: 'category' } }))).toEqual(
      []
    )
  })

  it('offers pin and hide for an unpinned tool', () => {
    expect(ids(ctx())).toEqual(['home:pin', 'home:hide'])
  })

  it('pin calls onChange with the tool appended and focus on the pinned row', () => {
    const c = ctx({ prefs: { pinned: ['a'], hidden: [] } })
    buildHomePaletteActions(c).find((a) => a.id === 'home:pin')!.handler!()
    expect(c.onChange).toHaveBeenCalledWith({ pinned: ['a', 'notes'], hidden: [] }, 'notes')
  })

  it('offers unpin and move up/down inside the pinned section', () => {
    const c = ctx({
      item: toolItem({ homeSection: 'pinned' }),
      prefs: { pinned: ['a', 'notes', 'b'], hidden: [] },
    })
    expect(ids(c)).toEqual(['home:unpin', 'home:move-up', 'home:move-down', 'home:hide'])
  })

  it('omits move up for the first and move down for the last pinned tool', () => {
    const first = ctx({
      item: toolItem({ homeSection: 'pinned' }),
      prefs: { pinned: ['notes', 'b'], hidden: [] },
    })
    expect(ids(first)).not.toContain('home:move-up')
    expect(ids(first)).toContain('home:move-down')
    const last = ctx({
      item: toolItem({ homeSection: 'pinned' }),
      prefs: { pinned: ['b', 'notes'], hidden: [] },
    })
    expect(ids(last)).toContain('home:move-up')
    expect(ids(last)).not.toContain('home:move-down')
  })

  it('does not offer move actions for a pinned tool shown outside the pinned section', () => {
    const c = ctx({ prefs: { pinned: ['a', 'notes'], hidden: [] } })
    expect(ids(c)).toEqual(['home:unpin', 'home:hide'])
  })

  it('move up / unpin call onChange with the new order', () => {
    const c = ctx({
      item: toolItem({ homeSection: 'pinned' }),
      prefs: { pinned: ['a', 'notes'], hidden: [] },
    })
    const actions = buildHomePaletteActions(c)
    actions.find((a) => a.id === 'home:move-up')!.handler!()
    expect(c.onChange).toHaveBeenLastCalledWith({ pinned: ['notes', 'a'], hidden: [] }, 'notes')
    actions.find((a) => a.id === 'home:unpin')!.handler!()
    expect(c.onChange).toHaveBeenLastCalledWith({ pinned: ['a'], hidden: [] }, 'notes')
  })

  it('adds open settings when the tool has settings', () => {
    const c = ctx({ hasSettings: true })
    expect(ids(c)).toEqual(['home:pin', 'home:settings', 'home:hide'])
    buildHomePaletteActions(c).find((a) => a.id === 'home:settings')!.handler!()
    expect(c.openSettings).toHaveBeenCalledWith('notes')
  })

  it('offers "show on home" for a hidden tool', () => {
    const c = ctx({ prefs: { pinned: [], hidden: ['notes'] } })
    expect(ids(c)).toEqual(['home:pin', 'home:unhide'])
    buildHomePaletteActions(c).find((a) => a.id === 'home:unhide')!.handler!()
    expect(c.onChange).toHaveBeenCalledWith({ pinned: [], hidden: [] }, 'notes')
  })

  it('hide calls onChange with the tool hidden and unpinned', () => {
    const c = ctx({ prefs: { pinned: ['notes'], hidden: [] } })
    buildHomePaletteActions(c).find((a) => a.id === 'home:hide')!.handler!()
    expect(c.onChange).toHaveBeenCalledWith({ pinned: [], hidden: ['notes'] }, 'notes')
  })

  it('labels come from the translator and every action shows in the menu', () => {
    const actions = buildHomePaletteActions(ctx({ hasSettings: true }))
    expect(actions.map((a) => a.label)).toEqual([
      'home.actions.pin',
      'commandPalette.openSettings',
      'home.actions.hide',
    ])
    expect(actions.every((a) => a.showInMenu)).toBe(true)
  })
})
