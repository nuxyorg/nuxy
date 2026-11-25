import { describe, it, expect } from 'vitest'
import {
  collectCategories,
  filterAndSortApps,
  sidebarSections,
  SECTION_ALL,
  SECTION_FAVORITES,
} from '../utils/filter.ts'
import type { DesktopApp, StoredApps } from '../types.ts'

function app(partial: Partial<DesktopApp> & Pick<DesktopApp, 'id' | 'name'>): DesktopApp {
  return {
    genericName: null,
    categories: [],
    icon: null,
    desktopPath: `/usr/share/applications/${partial.id}.desktop`,
    source: 'system',
    flatpakId: null,
    ...partial,
  }
}

const APPS: DesktopApp[] = [
  app({ id: 'firefox', name: 'Firefox', categories: ['Network', 'WebBrowser'] }),
  app({ id: 'mpv', name: 'mpv Media Player', categories: ['AudioVideo', 'Player'] }),
  app({ id: 'code', name: 'Visual Studio Code', categories: ['Development', 'IDE'] }),
]

const STORED: StoredApps = {
  favorites: ['mpv'],
  recents: [
    { id: 'code', at: 200 },
    { id: 'firefox', at: 100 },
  ],
}

describe('collectCategories / sidebarSections', () => {
  it('returns sorted unique categories after Favourites and All', () => {
    const cats = collectCategories(APPS)
    expect(cats).toEqual(['AudioVideo', 'Development', 'IDE', 'Network', 'Player', 'WebBrowser'])
    expect(sidebarSections(cats)).toEqual([SECTION_FAVORITES, SECTION_ALL, ...cats])
  })
})

describe('filterAndSortApps', () => {
  it('puts favorites first, then recents, then A–Z for All', () => {
    const listed = filterAndSortApps(APPS, STORED, { query: '', section: SECTION_ALL })
    expect(listed.map((a) => a.id)).toEqual(['mpv', 'code', 'firefox'])
    expect(listed[0].favorite).toBe(true)
    expect(listed[1].recentAt).toBe(200)
  })

  it('filters favourites section', () => {
    const listed = filterAndSortApps(APPS, STORED, { query: '', section: SECTION_FAVORITES })
    expect(listed.map((a) => a.id)).toEqual(['mpv'])
  })

  it('filters by query on name / id / genericName', () => {
    const listed = filterAndSortApps(APPS, STORED, { query: 'fire', section: SECTION_ALL })
    expect(listed.map((a) => a.id)).toEqual(['firefox'])
  })

  it('filters by category section', () => {
    const listed = filterAndSortApps(APPS, STORED, { query: '', section: 'Development' })
    expect(listed.map((a) => a.id)).toEqual(['code'])
  })
})
