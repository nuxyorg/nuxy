/* cspell:ignore recents prefs opower stremio İstanbul */
import { describe, it, expect } from 'vitest'
import { buildHomeSections, type HomeOptions } from '../utils/home-sections.ts'
import { buildOmnibarSections } from '../utils/list-results.ts'
import type { Tool, ListItem } from '../types.ts'

const tool = (id: string, name: string, category?: string): Tool =>
  ({ id, manifest: { id, name, ...(category ? { category } : {}) } }) as Tool

const TOOLS: Tool[] = [
  tool('power', 'Power', 'system'),
  tool('packages', 'Packages', 'system'),
  tool('notes', 'Notes', 'productivity'),
  tool('clip', 'Clipboard', 'productivity'),
  tool('vd', 'Video Downloader', 'media'),
  tool('dm', 'Download Manager', 'media'),
  tool('qb', 'qBittorrent', 'media'),
  tool('nyaa', 'Nyaa', 'media'),
  tool('stremio', 'Stremio', 'media'),
  tool('misc', 'Misc'),
  tool('weird', 'Weird', 'not-a-category'),
]

const opts = (over: Partial<HomeOptions> = {}): HomeOptions => ({
  pinned: [],
  hidden: [],
  showHidden: false,
  ...over,
})

const ids = (items: ListItem[]) => items.map((i) => i.id)

describe('buildHomeSections', () => {
  it('orders sections: pinned, recent, all tools', () => {
    const sections = buildHomeSections(TOOLS, ['notes'], opts({ pinned: ['vd'] }))
    expect(sections.map((s) => s.id)).toEqual(['pinned', 'recent', 'all'])
    expect(sections.every((s) => s.home)).toBe(true)
  })

  it('keeps pinned in the user order and skips unknown ids', () => {
    const [pinned] = buildHomeSections(TOOLS, [], opts({ pinned: ['qb', 'gone', 'power'] }))
    expect(ids(pinned.items)).toEqual(['qb', 'power'])
    expect(pinned.items.every((i) => i.isTool && i.kind === 'tool')).toBe(true)
    expect(pinned.items[0].homeSection).toBe('pinned')
  })

  it('lists the 5 most recent tools, skipping pinned ones', () => {
    const recent = ['power', 'notes', 'clip', 'vd', 'dm', 'qb', 'nyaa']
    const sections = buildHomeSections(TOOLS, recent, opts({ pinned: ['notes'] }))
    const recentSection = sections.find((s) => s.id === 'recent')!
    expect(ids(recentSection.items)).toEqual(['power', 'clip', 'vd', 'dm', 'qb'])
    expect(recentSection.items[0].homeSection).toBe('recent')
  })

  it('omits empty pinned and recent sections', () => {
    const sections = buildHomeSections(TOOLS, [], opts())
    expect(sections.map((s) => s.id)).toEqual(['all'])
  })

  it('lists every tool as a flat alphabetical list, with no category grouping', () => {
    const [all] = buildHomeSections(TOOLS, [], opts())
    expect(ids(all.items)).toEqual([
      'clip',
      'dm',
      'misc',
      'notes',
      'nyaa',
      'packages',
      'power',
      'qb',
      'stremio',
      'vd',
      'weird',
    ])
    // No "All tools" header on home: the list speaks for itself.
    expect(all.label).toBe('')
    expect(all.labelKey).toBeUndefined()
    expect(all.items.every((i) => i.kind === 'tool' && i.isTool)).toBe(true)
    expect(all.items.every((i) => i.homeSection === 'all')).toBe(true)
    expect(all.items.some((i) => 'indent' in i || 'expanded' in i)).toBe(false)
  })

  it('does not repeat pinned or recent tools in the all-tools list', () => {
    const sections = buildHomeSections(TOOLS, ['notes'], opts({ pinned: ['vd'] }))
    const all = sections.find((s) => s.id === 'all')!
    expect(ids(all.items)).not.toContain('vd')
    expect(ids(all.items)).not.toContain('notes')
    expect(all.items).toHaveLength(TOOLS.length - 2)
  })

  it('omits the all-tools section when every tool is pinned or recent', () => {
    const sections = buildHomeSections(TOOLS.slice(0, 2), ['packages'], opts({ pinned: ['power'] }))
    expect(sections.map((s) => s.id)).toEqual(['pinned', 'recent'])
  })

  it('filters hidden tools from every home section', () => {
    const sections = buildHomeSections(
      TOOLS,
      ['notes', 'power'],
      opts({ pinned: ['power'], hidden: ['power', 'packages'] })
    )
    expect(sections.map((s) => s.id)).toEqual(['recent', 'all'])
    const all = sections[1]
    expect(ids(all.items)).not.toContain('power')
    expect(ids(all.items)).not.toContain('packages')
  })

  it('shows hidden tools marked when showHidden is on', () => {
    const [, all] = buildHomeSections(
      TOOLS,
      [],
      opts({ pinned: ['vd'], hidden: ['power'], showHidden: true })
    )
    const power = all.items.find((i) => i.id === 'power')!
    expect(power.hiddenFromHome).toBe(true)
  })

  it('returns no sections when there are no tools', () => {
    expect(buildHomeSections([], [], opts())).toEqual([])
  })
})

describe('buildOmnibarSections with home options', () => {
  it('uses home sections for an empty query', () => {
    const { sections, flatItems } = buildOmnibarSections(TOOLS, '', {}, ['notes'], [], {}, opts())
    expect(sections.map((s) => s.id)).toEqual(['recent', 'all'])
    expect(flatItems[0].id).toBe('notes')
  })

  it('keeps a flat tools list while typing, ignoring hidden', () => {
    const { sections } = buildOmnibarSections(
      TOOLS,
      'o',
      {},
      [],
      [],
      {},
      opts({ hidden: ['power'] })
    )
    expect(sections[0].id).toBe('tools')
    expect(sections[0].items.some((i) => i.id === 'power')).toBe(true)
  })

  it('boosts pinned, then recent tools while typing', () => {
    // all match "o": Power, Notes, Video Downloader, Download Manager, qBittorrent, Stremio
    const { sections } = buildOmnibarSections(
      TOOLS,
      'o',
      {},
      ['stremio'],
      [],
      {},
      opts({ pinned: ['dm'] })
    )
    const order = ids(sections[0].items)
    expect(order[0]).toBe('dm')
    expect(order[1]).toBe('stremio')
  })

  it('still lets strong query affinity beat the small boost', () => {
    const usage = { power: { count: 5, queries: ['o', 'ow', 'opower'] } }
    const { sections } = buildOmnibarSections(
      TOOLS,
      'o',
      {},
      ['stremio'],
      [],
      usage,
      opts({ pinned: ['dm'] })
    )
    expect(sections[0].items[0].id).toBe('power')
  })
})
