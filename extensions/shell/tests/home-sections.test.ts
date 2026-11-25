/* cspell:ignore recents prefs opower stremio İstanbul */
import { describe, it, expect } from 'vitest'
import { buildHomeSections, toolCategory, type HomeOptions } from '../utils/home-sections.ts'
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
  activeCategory: null,
  ...over,
})

const ids = (items: ListItem[]) => items.map((i) => i.id)

describe('toolCategory', () => {
  it('returns the manifest category or utilities for missing/unknown', () => {
    expect(toolCategory(tool('a', 'A', 'media'))).toBe('media')
    expect(toolCategory(tool('b', 'B'))).toBe('utilities')
    expect(toolCategory(tool('c', 'C', 'not-a-category'))).toBe('utilities')
  })
})

describe('buildHomeSections', () => {
  it('orders sections: pinned, recent, category rows', () => {
    const sections = buildHomeSections(TOOLS, ['notes'], opts({ pinned: ['vd'] }))
    expect(sections.map((s) => s.id)).toEqual(['pinned', 'recent', 'categories'])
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
    expect(sections.map((s) => s.id)).toEqual(['categories'])
  })

  it('lists one category row per non-empty category in EXTENSION_CATEGORIES order', () => {
    const [cats] = buildHomeSections(TOOLS, [], opts())
    expect(ids(cats.items)).toEqual([
      'category:system',
      'category:productivity',
      'category:media',
      'category:utilities',
    ])
    expect(cats.label).toBe('')
    expect(cats.labelKey).toBeUndefined()
    expect(cats.items.every((i) => i.kind === 'category' && i.homeSection === 'categories')).toBe(
      true
    )
    expect(cats.items.some((i) => i.isTool)).toBe(false)

    const media = cats.items.find((i) => i.id === 'category:media')!
    expect(media.title).toBe('Media')
    expect(media.count).toBe(5)
    expect(media.subtitle).toContain('Download Manager')
    expect(media.subtitle).toContain('+2')
    expect(media.icon).toBe('video')

    const utilities = cats.items.find((i) => i.id === 'category:utilities')!
    expect(utilities.count).toBe(2)
    expect(ids([utilities])).toEqual(['category:utilities'])
  })

  it('still lists pinned and recent tools inside category counts on root', () => {
    const sections = buildHomeSections(TOOLS, ['notes'], opts({ pinned: ['vd'] }))
    const cats = sections.find((s) => s.id === 'categories')!
    expect(cats.items.find((i) => i.id === 'category:media')!.count).toBe(5)
    expect(cats.items.find((i) => i.id === 'category:productivity')!.count).toBe(2)
  })

  it('drills into a category: only that category’s tools, A–Z, including pinned', () => {
    const sections = buildHomeSections(
      TOOLS,
      ['notes'],
      opts({ pinned: ['power'], activeCategory: 'system' })
    )
    expect(sections.map((s) => s.id)).toEqual(['category:system'])
    expect(sections[0].label).toBe('System')
    expect(sections[0].labelKey).toBe('categories.system')
    expect(ids(sections[0].items)).toEqual(['packages', 'power'])
    expect(
      sections[0].items.every((i) => i.homeSection === 'category' && i.category === 'system')
    ).toBe(true)
  })

  it('omits empty categories and returns no sections when every tool is hidden', () => {
    const sections = buildHomeSections(
      TOOLS.slice(0, 2),
      [],
      opts({ hidden: ['power', 'packages'] })
    )
    expect(sections).toEqual([])
  })

  it('filters hidden tools from category rows and drill-in', () => {
    const root = buildHomeSections(
      TOOLS,
      ['notes', 'power'],
      opts({ pinned: ['power'], hidden: ['power', 'packages'] })
    )
    expect(root.map((s) => s.id)).toEqual(['recent', 'categories'])
    const system = root[1].items.find((i) => i.id === 'category:system')
    expect(system).toBeUndefined()

    const drilled = buildHomeSections(
      TOOLS,
      [],
      opts({ hidden: ['power'], activeCategory: 'system' })
    )
    expect(ids(drilled[0].items)).toEqual(['packages'])
  })

  it('shows hidden tools marked when showHidden is on', () => {
    const sections = buildHomeSections(
      TOOLS,
      [],
      opts({ pinned: ['vd'], hidden: ['power'], showHidden: true, activeCategory: 'system' })
    )
    const power = sections[0].items.find((i) => i.id === 'power')!
    expect(power.hiddenFromHome).toBe(true)
  })

  it('returns no sections when there are no tools', () => {
    expect(buildHomeSections([], [], opts())).toEqual([])
  })

  it('uses the translator for category labels and +N', () => {
    const t = (key: string, vars?: Record<string, string | number>) => {
      if (key === 'categories.media') return 'Médias'
      if (key === 'home.more') return `+${vars?.count}`
      return key
    }
    const [cats] = buildHomeSections(TOOLS, [], opts({ t }))
    const media = cats.items.find((i) => i.id === 'category:media')!
    expect(media.title).toBe('Médias')
    expect(media.subtitle?.endsWith('+2')).toBe(true)
  })
})

describe('buildOmnibarSections with home options', () => {
  it('uses home sections for an empty query', () => {
    const { sections, flatItems } = buildOmnibarSections(TOOLS, '', {}, ['notes'], [], {}, opts())
    expect(sections.map((s) => s.id)).toEqual(['recent', 'categories'])
    expect(flatItems[0].id).toBe('notes')
    expect(flatItems.some((i) => i.kind === 'category')).toBe(true)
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
