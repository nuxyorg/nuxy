/**
 * Regressions for bugs found in live edit / AC / tile use.
 * Prefer failing here before the same mistake reaches the UI again.
 */
import { describe, it, expect } from 'vitest'
import type { HaEntity } from '../types.ts'
import {
  linkedForToolbar,
  linkedToolbarRank,
  buildClimateControlRows,
} from '../utils/climate-controls.ts'
import {
  EMPTY_LAYOUT,
  addItemAt,
  countGridColumns,
  cycleItemSize,
  editGridSlots,
  footprint,
  moveItem,
  resizeItem,
  type HaLayout,
} from '../utils/layout.ts'
import { planCardContent } from '../utils/card-content.ts'

function sw(entityId: string, name: string, state = 'off', domain = 'switch'): HaEntity {
  return { entityId, domain, name, state, attributes: {} }
}

function light(id: string, name = id): HaEntity {
  return { entityId: id, domain: 'light', name, state: 'off', attributes: {} }
}

describe('regression: AC header toolbar flood', () => {
  it.each([
    ['switch.ac_option', 'Option'],
    ['switch.ac_condition_flag', 'Condition'],
    ['switch.ac_action', 'Action'],
    ['switch.ac_direction', 'Direction'],
    ['switch.bedroom_ac_automation', 'Automation'],
  ] as const)('does not treat %s (%s) as purify via bare "ion"', (id, name) => {
    expect(linkedToolbarRank(sw(id, name))).toBe(-1)
  })

  it.each([
    ['light.kitchen_lamp', 'Kitchen Lamp'],
    ['switch.ac_delight_mode', 'Delight'],
    ['switch.ac_highlight', 'Highlight'],
  ] as const)('does not treat random light-ish %s as display', (id, name) => {
    expect(
      linkedToolbarRank(sw(id, name, 'off', id.startsWith('light') ? 'light' : 'switch'))
    ).toBe(-1)
  })

  it('accepts the four real toolbar categories and rejects junk', () => {
    expect(linkedToolbarRank(sw('switch.ac_display', 'Display'))).toBe(0)
    expect(linkedToolbarRank(sw('switch.ac_beep', 'Beep'))).toBe(1)
    expect(linkedToolbarRank(sw('switch.ac_sleep', 'Sleep'))).toBe(2)
    expect(linkedToolbarRank(sw('switch.ac_spi', 'SPI'))).toBe(3)
    expect(linkedToolbarRank(sw('switch.ac_ionizer', 'Ionizer'))).toBe(3)
    expect(linkedToolbarRank(sw('switch.ac_raw', 'Raw dump'))).toBe(-1)
  })

  it('keeps at most one icon per category even when SmartThings duplicates flood in', () => {
    const linked = [
      sw('switch.ac_display', 'Display', 'on'),
      sw('switch.ac_display_2', 'Display 2'),
      light('light.ac_panel_light', 'Panel Light'),
      sw('switch.ac_beep', 'Beep'),
      sw('switch.ac_mute', 'Mute'),
      sw('switch.ac_sleep', 'Sleep'),
      sw('switch.ac_good_sleep', 'Good Sleep'),
      sw('switch.ac_spi', 'SPI'),
      sw('switch.ac_ionizer', 'Ionizer', 'on'),
      sw('switch.ac_plasma', 'Plasma'),
      // Former false positives that painted as sparkle/sun icons:
      sw('switch.ac_option', 'Option'),
      sw('switch.ac_condition', 'Condition'),
      sw('switch.ac_mystery', 'Toggle'),
    ]
    const tools = linkedForToolbar(linked)
    expect(tools.map((e) => e.entityId)).toEqual([
      'switch.ac_display',
      'switch.ac_beep',
      'switch.ac_good_sleep',
      'switch.ac_ionizer',
    ])
    expect(tools).toHaveLength(4)
  })

  it('header control rows never list more linked icons than the toolbar allowlist', () => {
    const linked = Array.from({ length: 20 }, (_, i) =>
      sw(`switch.ac_option_${i}`, `Option ${i}`, i % 2 ? 'on' : 'off')
    ).concat([
      sw('switch.ac_display', 'Display'),
      sw('switch.ac_beep', 'Beep'),
      sw('switch.ac_sleep', 'Sleep'),
      sw('switch.ac_spi', 'SPI'),
    ])
    const header = buildClimateControlRows({
      entityId: 'climate.ac',
      domain: 'climate',
      name: 'AC',
      state: 'heat',
      attributes: { hvac_modes: ['heat'], fan_modes: [], preset_modes: [] },
      linked,
    }).at(0)!
    const linkedIds = header.filter((c) => c.kind === 'linked').map((c) => c.id)
    expect(linkedIds).toHaveLength(4)
    expect(linkedIds.every((id) => !id.includes('option'))).toBe(true)
  })
})

describe('regression: grid column count (minmax space)', () => {
  const fiveMinmax =
    'minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr)'

  it('naive split doubles the track count (the bug we hit in edit mode)', () => {
    expect(fiveMinmax.split(' ').filter(Boolean)).toHaveLength(10)
  })

  it('countGridColumns returns 5 and stays stable if implicit tracks look the same', () => {
    expect(countGridColumns(fiveMinmax)).toBe(5)
    // 10 computed tracks (edit flood) must not be read as 20 tokens.
    const ten = Array.from({ length: 10 }, () => 'minmax(0px, 1fr)').join(' ')
    expect(ten.split(' ').filter(Boolean)).toHaveLength(20)
    expect(countGridColumns(ten)).toBe(10)
  })
})

describe('regression: size cycle skips instead of hard-blocking', () => {
  it('skips 2×1 on the last column and lands on 1×2', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 5, row: 1, size: '1x1' } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const next = cycleItemSize(layout, 'light.a', 'light', 5, sizes)
    expect(next).toMatchObject({ skipped: ['2x1'], size: '1x2' })
    expect(next.layout.items['light.a']?.size).toBe('1x2')
  })

  it('reports every candidate skipped when nothing else fits (climate at last column)', () => {
    // climate order: 3×3 → 2×2 → 2×1 → 1×1. From 1×1 at col 5 every larger size fails fits().
    const climateLayout: HaLayout = {
      version: 2,
      items: { 'climate.ac': { col: 5, row: 1, size: '1x1' } },
    }
    const climateSizes = new Map([['climate.ac', { w: 1, h: 1 }]])
    const cycled = cycleItemSize(climateLayout, 'climate.ac', 'climate', 5, climateSizes)
    expect(cycled.size).toBeNull()
    expect(cycled.layout).toBe(climateLayout)
    expect(cycled.skipped).toEqual(['3x3', '2x2', '2x1'])
  })
})

describe('regression: resize/move push (no silent overlap / refuse)', () => {
  it('growing 1×1 → 2×1 pushes the neighbour instead of no-op', () => {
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
    expect(next).not.toBe(layout)
    expect(next.items['light.a']?.size).toBe('2x1')
    expect(next.items['light.b']?.col).toBeGreaterThan(2)
  })

  it('moving a light into an AC footprint pushes the AC rather than freezing', () => {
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
    expect(next).not.toBe(layout)
    expect(next.items['light.a']?.col).toBe(3)
    expect(next.items['climate.ac']).toBeTruthy()
  })
})

describe('regression: add on empty cell must not say "does not fit"', () => {
  it('places a 1×1 on a free cell beside a 3×3 AC', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'climate.ac': { col: 1, row: 1, size: '3x3' } },
      skipped: ['light.spare'],
    }
    const sizes = new Map([['climate.ac', { w: 3, h: 3 }]])
    const spare = light('light.spare', 'Spare')
    const next = addItemAt(layout, spare, 4, 1, 5, sizes)
    expect(next).not.toBe(layout)
    expect(next.items['light.spare']).toMatchObject({ col: 4, row: 1 })
  })

  it('edit slots under the AC are occupied so the picker never opens on a false empty', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'climate.ac': { col: 1, row: 1, size: '3x3' } },
    }
    const sizes = new Map([
      ['climate.ac', footprint({ domain: 'climate', related: [] }, layout.items['climate.ac'])],
    ])
    const slots = editGridSlots(layout, sizes, 5, 1)
    expect(slots.find((s) => s.col === 2 && s.row === 2)?.empty).toBe(false)
    expect(slots.find((s) => s.col === 4 && s.row === 1)?.empty).toBe(true)
  })

  it('media default 2×1 on a tight cell still places via push or 1×1 fallback', () => {
    const layout: HaLayout = {
      version: 2,
      items: { 'light.a': { col: 2, row: 1, size: '1x1' } },
    }
    const sizes = new Map([['light.a', { w: 1, h: 1 }]])
    const player: HaEntity = {
      entityId: 'media_player.lounge',
      domain: 'media_player',
      name: 'Lounge',
      state: 'idle',
      attributes: {},
    }
    const next = addItemAt(layout, player, 1, 1, 5, sizes)
    expect(next.items['media_player.lounge']).toMatchObject({ col: 1, row: 1 })
  })
})

describe('regression: tile content must not clip sparklines', () => {
  const plug: HaEntity = {
    entityId: 'switch.plug',
    domain: 'switch',
    name: 'Plug',
    state: 'on',
    attributes: {},
    related: [
      {
        entityId: 'sensor.plug_power',
        key: 'power',
        name: 'Power',
        state: '0',
        unit: 'W',
        display: '0 W',
      },
      {
        entityId: 'sensor.plug_energy',
        key: 'energy',
        name: 'Energy Today',
        state: '3',
        unit: 'Wh',
        display: '3 Wh',
      },
      {
        entityId: 'sensor.plug_month',
        key: 'energy_month',
        name: 'Energy Month',
        state: '3',
        unit: 'Wh',
        display: '3 Wh',
      },
    ],
  }

  it.each([
    ['1x1', 'both', { spark: false, secondary: 0, primary: true, layout: 'stack' }],
    ['2x1', 'both', { spark: true, secondary: 0, primary: true, layout: 'split' }],
    ['2x2', 'both', { spark: true, secondary: 2, primary: true, layout: 'stack' }],
    ['1x2', 'both', { spark: true, secondary: 0, primary: true, layout: 'stack' }],
    ['1x2', 'detail', { spark: true, secondary: 0, primary: true, layout: 'stack' }],
    ['1x2', 'switch', { spark: false, secondary: 0, primary: false, layout: 'stack' }],
  ] as const)(
    '%s / %s uses width for a side graph instead of stacking junk',
    (size, mode, flags) => {
      const plan = planCardContent(plug, { col: 1, row: 1, size, mode })
      expect(plan.showSparkline).toBe(flags.spark)
      expect(plan.secondaryReadings).toHaveLength(flags.secondary)
      expect(plan.showPrimaryReading).toBe(flags.primary)
      expect(plan.layout).toBe(flags.layout)
    }
  )
})

describe('regression: empty layout helpers stay safe', () => {
  it('countGridColumns never returns 0', () => {
    expect(countGridColumns('')).toBe(1)
    expect(countGridColumns('   ')).toBe(1)
  })

  it('addItemAt on EMPTY_LAYOUT at 1,1 works', () => {
    const next = addItemAt(EMPTY_LAYOUT, light('light.a'), 1, 1, 5, new Map())
    expect(next.items['light.a']).toMatchObject({ col: 1, row: 1 })
  })
})
