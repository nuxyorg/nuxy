import { describe, it, expect } from 'vitest'
import { CATALOG, filterCatalog } from '../utils/catalog.ts'

describe('ui-gallery catalog', () => {
  it('has unique ids and a nuxy-* tag for every entry', () => {
    const ids = CATALOG.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const e of CATALOG) expect(e.tag).toMatch(/^nuxy-[a-z-]+$/)
  })

  it('covers the core UI kit elements', () => {
    const tags = new Set(CATALOG.map((e) => e.tag))
    for (const tag of [
      'nuxy-button',
      'nuxy-list',
      'nuxy-select-box',
      'nuxy-switch',
      'nuxy-progress-bar',
      'nuxy-sparkline',
      'nuxy-tabs',
      'nuxy-modal',
      'nuxy-two-panel',
    ]) {
      expect(tags.has(tag), tag).toBe(true)
    }
  })

  it('filters by label, tag or category, case-insensitively', () => {
    expect(filterCatalog(CATALOG, 'BUTTON').map((e) => e.tag)).toContain('nuxy-button')
    expect(filterCatalog(CATALOG, 'nuxy-switch').map((e) => e.tag)).toEqual(['nuxy-switch'])
    expect(filterCatalog(CATALOG, '').length).toBe(CATALOG.length)
    expect(filterCatalog(CATALOG, 'zzz-nothing')).toEqual([])
  })
})

describe('ui-gallery deprecated flags', () => {
  it('match the ui-default deprecation list', async () => {
    const { DEPRECATED_TAGS } = await import('../../ui-default/src/deprecated.ts')
    for (const e of CATALOG) {
      expect(Boolean(e.deprecated), e.tag).toBe(DEPRECATED_TAGS.has(e.tag))
    }
  })
})

describe('groupCatalog', () => {
  it('groups entries by category in catalog order, keeping entry order', async () => {
    const { groupCatalog } = await import('../utils/catalog.ts')
    const groups = groupCatalog(CATALOG)
    expect(groups.map((g) => g.category)).toEqual([...new Set(CATALOG.map((e) => e.category))])
    expect(groups.flatMap((g) => g.entries)).toEqual(CATALOG)
  })

  it('returns no empty groups', async () => {
    const { groupCatalog } = await import('../utils/catalog.ts')
    const groups = groupCatalog(filterCatalog(CATALOG, 'switch'))
    expect(groups).toEqual([
      { category: 'Inputs', entries: [expect.objectContaining({ tag: 'nuxy-switch' })] },
    ])
  })
})

describe('visibleCatalog', () => {
  it('hides deprecated entries unless asked to show them', async () => {
    const { visibleCatalog } = await import('../utils/catalog.ts')
    expect(visibleCatalog(CATALOG, false).some((e) => e.deprecated)).toBe(false)
    expect(visibleCatalog(CATALOG, true)).toEqual(CATALOG)
  })
})
