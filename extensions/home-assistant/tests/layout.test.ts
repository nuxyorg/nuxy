import { describe, it, expect } from 'vitest'
import type { HaEntity } from '../types.ts'
import {
  EMPTY_LAYOUT,
  addItemAt,
  addAllFromDomain,
  addAllFromGroup,
  availableEntities,
  countGridColumns,
  filterAvailableEntities,
  cycleItemMode,
  cycleItemSize,
  editGridSlots,
  footprint,
  gridStyle,
  moveItem,
  normalizeLayout,
  packDefaults,
  removeItem,
  resizeItem,
  visibleEntities,
  type HaLayout,
  type LayoutDir,
} from '../utils/layout.ts'

function entity(id: string, domain = id.split('.')[0]!): HaEntity {
  return { entityId: id, domain, name: id, state: 'off', attributes: {} }
}

describe('countGridColumns', () => {
  it('does not double-count minmax tracks that contain a space', () => {
    expect(
      countGridColumns(
        'minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr)'
      )
    ).toBe(5)
    expect(countGridColumns('40px 1fr 1fr')).toBe(3)
    expect(countGridColumns('none')).toBe(1)
  })
})

describe('footprint', () => {
  it('reserves 3×3 for climate and honors layout size for tiles', () => {
    expect(footprint(entity('climate.ac'))).toEqual({ w: 3, h: 3 })
    expect(footprint(entity('light.kitchen'))).toEqual({ w: 1, h: 1 })
    expect(footprint(entity('switch.plug'), { col: 1, row: 1, size: '2x1' })).toEqual({
      w: 2,
      h: 1,
    })
  })
})

describe('normalizeLayout', () => {
  it('returns empty layout for null/invalid input', () => {
    expect(normalizeLayout(null)).toEqual(EMPTY_LAYOUT)
    expect(normalizeLayout({})).toEqual(EMPTY_LAYOUT)
    expect(normalizeLayout({ version: 3, items: {} })).toEqual(EMPTY_LAYOUT)
  })

  it('migrates v1 → v2, drops hidden items into skipped, and keeps valid items', () => {
    const raw = {
      version: 1 as const,
      items: {
        'light.a': { col: 2, row: 1 },
        'light.b': { col: 0, row: 1 },
        'light.c': { col: 1, row: 1, hidden: true },
        bad: { col: 'x', row: 1 },
      },
    }
    expect(normalizeLayout(raw)).toEqual({
      version: 2,
      items: {
        'light.a': { col: 2, row: 1 },
      },
      skipped: ['light.c'],
    })
  })

  it('keeps size and mode on v2 items', () => {
    expect(
      normalizeLayout({
        version: 2,
        items: { 'switch.a': { col: 1, row: 1, size: '2x1', mode: 'both' } },
      })
    ).toEqual({
      version: 2,
      items: { 'switch.a': { col: 1, row: 1, size: '2x1', mode: 'both' } },
    })
  })
})

describe('packDefaults', () => {
  it('places unknown entities into free cells without moving existing ones', () => {
    const existing: HaLayout = {
      version: 2,
      items: { 'climate.ac': { col: 1, row: 1 } },
    }
    const entities = [entity('climate.ac'), entity('light.a'), entity('light.b')]
    const next = packDefaults(entities, 5, existing)
    expect(next.items['climate.ac']).toMatchObject({ col: 1, row: 1 })
    expect(next.items['light.a']).toMatchObject({ col: 4, row: 1 })
    expect(next.items['light.b']).toMatchObject({ col: 5, row: 1 })
  })

  it('packs climates before tiles when starting empty', () => {
    const entities = [entity('light.a'), entity('climate.ac'), entity('switch.b')]
    const next = packDefaults(entities, 5, EMPTY_LAYOUT)
    expect(next.items['climate.ac']).toMatchObject({ col: 1, row: 1, size: '3x3' })
    // After 3×3 AC at (1,1), free cells in row 1 are col 4 and 5.
    expect(next.items['light.a']).toMatchObject({ col: 4, row: 1 })
    expect(next.items['switch.b']).toMatchObject({ col: 5, row: 1 })
  })

  it('keeps existing placements when packing', () => {
    const existing: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 2, row: 3, size: '1x1' } },
    }
    const next = packDefaults([entity('light.a')], 5, existing)
    expect(next.items['light.a']).toMatchObject({ col: 2, row: 3 })
  })
})

describe('removeItem / addItemAt / availableEntities', () => {
  it('removes a card and frees its cells', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 1, row: 1, size: '2x1' },
        'light.b': { col: 3, row: 1 },
      },
    }
    const next = removeItem(layout, 'light.a')
    expect(next.items['light.a']).toBeUndefined()
    expect(next.items['light.b']).toEqual({ col: 3, row: 1 })
    expect(next.skipped).toEqual(['light.a'])
  })

  it('does not auto-pack skipped entities', () => {
    const existing: HaLayout = {
      version: 2,
      items: {},
      skipped: ['light.a'],
    }
    const next = packDefaults([entity('light.a'), entity('light.b')], 5, existing)
    expect(next.items['light.a']).toBeUndefined()
    expect(next.items['light.b']).toMatchObject({ col: 1, row: 1 })
    expect(next.skipped).toEqual(['light.a'])
  })

  it('adds an entity at a cell with default size when it fits', () => {
    const layout: HaLayout = { version: 2, items: { 'light.a': { col: 1, row: 1 } } }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = addItemAt(layout, entity('light.b'), 2, 1, 5, sizes)
    expect(next.items['light.b']).toMatchObject({ col: 2, row: 1, size: '1x1' })
  })

  it('lists entities missing from the board', () => {
    const entities = [entity('light.a'), entity('light.b'), entity('switch.c')]
    const layout: HaLayout = { version: 2, items: { 'light.a': { col: 1, row: 1 } } }
    expect(availableEntities(entities, layout).map((e) => e.entityId)).toEqual([
      'light.b',
      'switch.c',
    ])
  })

  it('filters available entities by query words', () => {
    const entities = [
      entity('light.spare', 'Spare Lamp'),
      entity('switch.plug', 'Desk Plug'),
      entity('light.hall', 'Hall'),
    ]
    const layout: HaLayout = { version: 2, items: {} }
    expect(filterAvailableEntities(entities, layout, 'plug').map((e) => e.entityId)).toEqual([
      'switch.plug',
    ])
  })

  it('adds every available entity from a domain into free cells', () => {
    const entities = [entity('light.a'), entity('light.b'), entity('light.c'), entity('switch.d')]
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 1, row: 1, size: '1x1' } },
      skipped: ['light.b', 'light.c', 'switch.d'],
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = addAllFromDomain(layout, entities, 'light', 5, sizes)
    expect(next.items['light.b']).toBeTruthy()
    expect(next.items['light.c']).toBeTruthy()
    expect(next.items['switch.d']).toBeUndefined()
  })

  it('adds every available entity from an area into free cells', () => {
    const entities = [
      { ...entity('light.a'), area: 'Kitchen' },
      { ...entity('light.b'), area: 'Kitchen' },
      { ...entity('switch.d'), area: 'Hall' },
    ]
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 1, row: 1, size: '1x1' } },
      skipped: ['light.b', 'switch.d'],
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = addAllFromGroup(layout, entities, { kind: 'area', value: 'Kitchen' }, 5, sizes)
    expect(next.items['light.b']).toBeTruthy()
    expect(next.items['switch.d']).toBeUndefined()
  })
})

describe('moveItem', () => {
  const dirs: LayoutDir[] = ['up', 'down', 'left', 'right']

  it('moves a tile into an empty neighbor cell', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 2, row: 2 },
        'light.b': { col: 5, row: 5 },
      },
    }
    const sizes = new Map([
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    expect(moveItem(layout, 'light.a', 'left', 5, sizes).items['light.a']).toEqual({
      col: 1,
      row: 2,
    })
    expect(moveItem(layout, 'light.a', 'right', 5, sizes).items['light.a']).toEqual({
      col: 3,
      row: 2,
    })
    expect(moveItem(layout, 'light.a', 'up', 5, sizes).items['light.a']).toEqual({
      col: 2,
      row: 1,
    })
    expect(moveItem(layout, 'light.a', 'down', 5, sizes).items['light.a']).toEqual({
      col: 2,
      row: 3,
    })
  })

  it('no-ops when moving past the left/top edge', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 1, row: 1 } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    for (const dir of ['left', 'up'] as LayoutDir[]) {
      expect(moveItem(layout, 'light.a', dir, 5, sizes)).toBe(layout)
    }
  })

  it('swaps with a blocking tile (iOS-style hole fill, no push)', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 1, row: 1 },
        'light.b': { col: 2, row: 1 },
      },
    }
    const sizes = new Map([
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    const next = moveItem(layout, 'light.a', 'right', 5, sizes)
    expect(next.items['light.a']).toEqual({ col: 2, row: 1 })
    expect(next.items['light.b']).toEqual({ col: 1, row: 1 })
  })

  it('pushes an AC aside when a light slides into its footprint', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'climate.ac': { col: 1, row: 1 },
        'light.a': { col: 4, row: 1 },
      },
    }
    const sizes = new Map([
      ['climate.ac', { w: 3, h: 3 }],
      ['light.a', { w: 1, h: 1 }],
    ])
    const next = moveItem(layout, 'light.a', 'left', 5, sizes)
    expect(next.items['light.a']).toEqual({ col: 3, row: 1 })
    // AC cannot fit the 1-cell hole → pushed to the next free 3×3.
    expect(next.items['climate.ac']).toMatchObject({ col: 1, row: 2 })
    expect(moveItem(layout, 'light.a', 'down', 5, sizes).items['light.a']).toEqual({
      col: 4,
      row: 2,
    })
  })

  it('adds onto an empty cell when a 2×1 default would overlap (push or 1×1)', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 2, row: 1, size: '1x1' } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const player = entity('media_player.lounge')
    const next = addItemAt(layout, player, 1, 1, 5, sizes)
    expect(next.items['media_player.lounge']).toMatchObject({ col: 1, row: 1 })
    // Either pushed the neighbour or fell back to 1×1 — cell (1,1) is occupied by the new card.
    expect(next.items['light.a']).toBeTruthy()
    expect(
      next.items['light.a']!.col !== 2 || next.items['media_player.lounge']?.size === '1x1'
    ).toBe(true)
  })

  it('slides an AC and swaps the right-hand widgets into the vacated strip', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'climate.ac': { col: 1, row: 1 },
        'light.a': { col: 4, row: 1 },
        'light.b': { col: 4, row: 2 },
      },
    }
    const sizes = new Map([
      ['climate.ac', { w: 3, h: 3 }],
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    const next = moveItem(layout, 'climate.ac', 'right', 5, sizes)
    expect(next.items['climate.ac']).toEqual({ col: 2, row: 1 })
    // Both widgets that sat in the entering column move into the hole (col 1), not further right.
    expect(next.items['light.a']).toEqual({ col: 1, row: 1 })
    expect(next.items['light.b']).toEqual({ col: 1, row: 2 })
  })

  it('allows moving AC when the destination is clear', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'climate.ac': { col: 1, row: 1 },
        'light.a': { col: 5, row: 5 },
      },
    }
    const sizes = new Map([
      ['climate.ac', { w: 3, h: 3 }],
      ['light.a', { w: 1, h: 1 }],
    ])
    const next = moveItem(layout, 'climate.ac', 'down', 5, sizes)
    expect(next.items['climate.ac']).toEqual({ col: 1, row: 2 })
    expect(next.items['light.a']).toEqual({ col: 5, row: 5 })
  })

  it('no-ops for unknown ids and unused dirs list stays typed', () => {
    const layout: HaLayout = { version: 2, items: { 'light.a': { col: 1, row: 1 } } }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    expect(moveItem(layout, 'missing', 'right', 5, sizes)).toBe(layout)
    expect(dirs).toHaveLength(4)
  })
})

describe('resizeItem / cycleItemSize / cycleItemMode', () => {
  it('resizes into free space without moving others', () => {
    const clear: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 1, row: 1, size: '1x1' }, 'light.b': { col: 5, row: 5 } },
    }
    const clearSizes = new Map([
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    expect(resizeItem(clear, 'light.a', '2x1', 5, clearSizes).items['light.a']).toMatchObject({
      size: '2x1',
    })
    expect(resizeItem(clear, 'light.a', '2x1', 5, clearSizes).items['light.b']).toEqual({
      col: 5,
      row: 5,
    })
  })

  it('pushes a blocking neighbour out of the new footprint (iOS-style)', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 1, row: 1, size: '1x1' },
        'light.b': { col: 2, row: 1, size: '1x1' },
      },
    }
    const sizes = new Map([
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    const next = resizeItem(layout, 'light.a', '2x1', 5, sizes)
    expect(next.items['light.a']).toMatchObject({ col: 1, row: 1, size: '2x1' })
    expect(next.items['light.b']).toMatchObject({ col: 3, row: 1 })
  })

  it('refuses a resize that cannot push within the grid', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 4, row: 1, size: '1x1' },
        'light.b': { col: 5, row: 1, size: '1x1' },
      },
    }
    const sizes = new Map([
      ['light.a', { w: 1, h: 1 }],
      ['light.b', { w: 1, h: 1 }],
    ])
    // 2×1 from col 4 needs col 5; only free cells are elsewhere but b has nowhere
    // that keeps a 2×1 fit at col 4… actually a fits 2×1 at col4 spanning 4-5, b must move.
    // With cols=5, b can go to (1,1). So this WOULD succeed with push.
    // Use a packed board where nothing fits:
    const packed: HaLayout = {
      version: 2,
      items: {
        'light.a': { col: 1, row: 1, size: '1x1' },
        'light.b': { col: 2, row: 1, size: '1x1' },
        'light.c': { col: 3, row: 1, size: '1x1' },
        'light.d': { col: 4, row: 1, size: '1x1' },
        'light.e': { col: 5, row: 1, size: '1x1' },
      },
    }
    const packedSizes = new Map(
      Object.keys(packed.items).map((id) => [id, { w: 1, h: 1 }] as const)
    )
    // Growing a to 2×1 needs to push b; b can move to row 2 — so push still works.
    // Refuse when the grown card itself cannot fit the columns:
    expect(resizeItem(layout, 'light.a', '3x3', 5, sizes)).toBe(layout)
    // And when every cell of the grown footprint is edge-clipped:
    expect(resizeItem(packed, 'light.e', '2x1', 5, packedSizes)).toBe(packed)
  })

  it('cycles size per domain and mode for switch-like tiles', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 1, row: 1, size: '1x1', mode: 'switch' } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = cycleItemSize(layout, 'light.a', 'light', 5, sizes)
    expect(next.size).toBe('2x1')
    expect(next.layout.items['light.a']?.size).toBe('2x1')
    expect(next.skipped).toEqual([])
    expect(cycleItemMode(layout, 'light.a', 'light').items['light.a']?.mode).toBe('both')
    expect(cycleItemMode(layout, 'light.a', 'sensor')).toBe(layout)
  })

  it('skips a size that cannot fit and lands on the next one', () => {
    // At col 5, 2×1 / 1×2 from the 1×1 cycle both need room; only staying… wait:
    // order is 1x1 → 2x1 → 1x2. From 1x1 at col 5, 2x1 fails (edge), 1x2 fits.
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 5, row: 1, size: '1x1' } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = cycleItemSize(layout, 'light.a', 'light', 5, sizes)
    expect(next.skipped).toEqual(['2x1'])
    expect(next.size).toBe('1x2')
    expect(next.layout.items['light.a']?.size).toBe('1x2')
  })
})

describe('editGridSlots', () => {
  it('lists every cell in the padded edit extent with empty flags', () => {
    const layout: HaLayout = {
      version: 2,
      items: {
        'climate.ac': { col: 1, row: 1 },
        'light.a': { col: 4, row: 1 },
      },
    }
    const sizes = new Map([
      ['climate.ac', { w: 3, h: 3 }],
      ['light.a', { w: 1, h: 1 }],
    ])
    const slots = editGridSlots(layout, sizes, 5, 1)
    // pad → rows 1..4, cols 1..5 = 20 cells (stable DOM under cards)
    expect(slots).toHaveLength(20)
    expect(slots.find((s) => s.col === 5 && s.row === 1)).toEqual({
      col: 5,
      row: 1,
      empty: true,
    })
    expect(slots.find((s) => s.col === 1 && s.row === 1)).toEqual({
      col: 1,
      row: 1,
      empty: false,
    })
    expect(slots.find((s) => s.col === 4 && s.row === 1)?.empty).toBe(false)
  })
})

describe('visibleEntities / gridStyle', () => {
  it('shows only entities that are on the board', () => {
    const entities = [entity('light.a'), entity('light.b'), entity('climate.ac')]
    const layout: HaLayout = {
      version: 2,
      items: {
        'light.b': { col: 2, row: 1 },
        'climate.ac': { col: 1, row: 2 },
      },
    }
    expect(visibleEntities(entities, layout, { editMode: false }).map((e) => e.entityId)).toEqual([
      'light.b',
      'climate.ac',
    ])
    expect(visibleEntities(entities, layout, { editMode: true }).map((e) => e.entityId)).toEqual([
      'light.b',
      'climate.ac',
    ])
  })

  it('builds CSS grid placement from layout + footprint', () => {
    expect(gridStyle({ col: 2, row: 3 }, { w: 1, h: 1 })).toEqual({
      gridColumn: '2 / span 1',
      gridRow: '3 / span 1',
    })
    expect(gridStyle({ col: 1, row: 1 }, { w: 3, h: 3 })).toEqual({
      gridColumn: '1 / span 3',
      gridRow: '1 / span 3',
    })
  })
})
