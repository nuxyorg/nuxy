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
  expanded: new Set(),
  glance: [],
  ...over,
})

const ids = (items: ListItem[]) => items.map((i) => i.id)

describe('toolCategory', () => {
  it('returns the manifest category or utilities for missing/unknown ones', () => {
    expect(toolCategory(TOOLS[0])).toBe('system')
    expect(toolCategory(tool('x', 'X'))).toBe('utilities')
    expect(toolCategory(tool('y', 'Y', 'bogus'))).toBe('utilities')
  })
})

describe('buildHomeSections', () => {
  it('orders sections: pinned, recent, categories', () => {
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

  it('emits one collapsed row per non-empty category in EXTENSION_CATEGORIES order', () => {
    const [cats] = buildHomeSections(TOOLS, [], opts())
    expect(ids(cats.items)).toEqual([
      'category:system',
      'category:productivity',
      'category:media',
      'category:utilities',
    ])
    const media = cats.items[2]
    expect(media.kind).toBe('category')
    expect(media.category).toBe('media')
    expect(media.count).toBe(5)
    expect(media.expanded).toBe(false)
    expect(media.icon).toBeTruthy()
  })

  it('builds the category subtitle from the first 3 tool names plus +N', () => {
    const [cats] = buildHomeSections(TOOLS, [], opts())
    const media = cats.items.find((i) => i.category === 'media')!
    // alphabetical: Download Manager, Nyaa, qBittorrent, Stremio, Video Downloader
    expect(media.subtitle).toBe('Download Manager, Nyaa, qBittorrent +2')
    const system = cats.items.find((i) => i.category === 'system')!
    expect(system.subtitle).toBe('Packages, Power')
  })

  it('uses the translator for category titles and the +N suffix', () => {
    const t = (key: string, vars?: Record<string, string | number>) =>
      key === 'home.more' ? `+${vars?.count} more` : `T(${key})`
    const [cats] = buildHomeSections(TOOLS, [], opts({ t }))
    const media = cats.items.find((i) => i.category === 'media')!
    expect(media.title).toBe('T(categories.media)')
    expect(media.subtitle).toBe('Download Manager, Nyaa, qBittorrent +2 more')
  })

  it('expands a category as an accordion with indented tool rows', () => {
    const [cats] = buildHomeSections(TOOLS, [], opts({ expanded: new Set(['system']) }))
    expect(ids(cats.items)).toEqual([
      'category:system',
      'packages',
      'power',
      'category:productivity',
      'category:media',
      'category:utilities',
    ])
    expect(cats.items[0].expanded).toBe(true)
    expect(cats.items[1]).toMatchObject({
      kind: 'tool',
      isTool: true,
      indent: true,
      category: 'system',
      homeSection: 'category',
    })
  })

  it('filters hidden tools from every home section', () => {
    const sections = buildHomeSections(
      TOOLS,
      ['notes', 'power'],
      opts({ pinned: ['power'], hidden: ['power', 'packages'] })
    )
    expect(sections.map((s) => s.id)).toEqual(['recent', 'categories'])
    const cats = sections[1]
    expect(cats.items.some((i) => i.category === 'system')).toBe(false)
  })

  it('shows hidden tools marked when showHidden is on', () => {
    const [, cats] = buildHomeSections(
      TOOLS,
      [],
      opts({
        pinned: ['power'],
        hidden: ['power'],
        showHidden: true,
        expanded: new Set(['system']),
      })
    )
    const power = cats.items.find((i) => i.id === 'power')!
    expect(power.hiddenFromHome).toBe(true)
    expect(cats.items.find((i) => i.id === 'category:system')!.count).toBe(2)
  })

  it('puts a single glance row first when glance segments exist', () => {
    const glance: ListItem[] = [
      { id: 'clock', title: '14:32', providerId: 'clock' },
      { id: 'weather', title: 'İstanbul 18°', providerId: 'weather' },
    ]
    const sections = buildHomeSections(TOOLS, [], opts({ glance }))
    expect(sections[0].id).toBe('glance')
    expect(sections[0].items).toHaveLength(1)
    expect(sections[0].items[0]).toMatchObject({ kind: 'glance', title: '14:32 · İstanbul 18°' })
    expect(sections[0].items[0].segments).toHaveLength(2)
  })

  it('returns no sections when there are no tools and no glance', () => {
    expect(buildHomeSections([], [], opts())).toEqual([])
  })
})

describe('buildOmnibarSections with home options', () => {
  it('uses home sections for an empty query', () => {
    const { sections, flatItems } = buildOmnibarSections(TOOLS, '', {}, ['notes'], [], {}, opts())
    expect(sections.map((s) => s.id)).toEqual(['recent', 'categories'])
    expect(flatItems[0].id).toBe('notes')
  })

  it('keeps a flat tools list while typing, ignoring categories and hidden', () => {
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
    expect(sections[0].items.every((i) => i.kind !== 'category')).toBe(true)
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
