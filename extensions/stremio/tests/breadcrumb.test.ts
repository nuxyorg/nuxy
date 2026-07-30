import { describe, it, expect } from 'vitest'
import { buildBreadcrumbSegments } from '../utils/breadcrumb.ts'

describe('buildBreadcrumbSegments', () => {
  it('returns nothing on the home screen', () => {
    expect(
      buildBreadcrumbSegments({
        view: 'meta',
        metaQuery: '',
        selectedMetaName: null,
        selectedMetaType: null,
        selectedEpisodeLabel: null,
        onHomeScreen: true,
      })
    ).toEqual([])
  })

  it('builds a search → title → episode path for series streams', () => {
    expect(
      buildBreadcrumbSegments({
        view: 'streams',
        metaQuery: 'got',
        selectedMetaName: 'Game of Thrones',
        selectedMetaType: 'series',
        selectedEpisodeLabel: 'S01E01',
        onHomeScreen: false,
      })
    ).toEqual([
      { label: 'got', depth: 0 },
      { label: 'Game of Thrones', depth: 1 },
      { label: 'S01E01', depth: 2 },
    ])
  })
})
