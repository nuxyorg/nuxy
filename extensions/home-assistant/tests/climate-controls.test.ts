import { describe, it, expect } from 'vitest'
import {
  buildClimateControlRows,
  clampClimateFocus,
  climateControlAt,
  moveClimateFocus,
  splitFanModes,
} from '../utils/climate-controls.ts'
import type { HaEntity } from '../types.ts'

function climate(overrides: Partial<HaEntity> = {}): HaEntity {
  return {
    entityId: 'climate.ac',
    domain: 'climate',
    name: 'AC',
    state: 'heat',
    attributes: {
      hvac_modes: ['off', 'heat', 'cool'],
      fan_modes: ['auto', 'low'],
      preset_modes: ['none', 'sleep'],
      ...overrides.attributes,
    },
    ...overrides,
  }
}

describe('splitFanModes', () => {
  it('orders speed levels and keeps auto in extras', () => {
    expect(splitFanModes(['turbo', 'auto', 'low', 'high', 'medium'])).toEqual({
      levels: ['low', 'medium', 'high', 'turbo'],
      extras: ['auto'],
    })
  })
})

describe('buildClimateControlRows', () => {
  it('builds a 2D grid matching the card: top band then mode/preset rows', () => {
    const rows = buildClimateControlRows(climate())
    expect(rows.map((r) => r.map((c) => c.id))).toEqual([
      // Left (−/+) then right top-row (fan + power icon)
      ['cooler', 'warmer', 'fan:low', 'fan:auto', 'power'],
      ['hvac:off', 'hvac:heat', 'hvac:cool'],
      ['preset:none', 'preset:sleep'],
    ])
  })

  it('keeps temp + power when mode lists are empty', () => {
    const rows = buildClimateControlRows(
      climate({ attributes: { hvac_modes: [], fan_modes: [], preset_modes: [] } })
    )
    expect(rows.map((r) => r.map((c) => c.id))).toEqual([['cooler', 'warmer', 'power']])
  })
})

describe('moveClimateFocus', () => {
  const rows = buildClimateControlRows(climate())

  it('moves across the top band into fan/power, then down into modes', () => {
    expect(moveClimateFocus(rows, 0, 0, 'right')).toEqual({ row: 0, col: 1 }) // warmer
    expect(moveClimateFocus(rows, 0, 1, 'right')).toEqual({ row: 0, col: 2 }) // fan:low
    expect(moveClimateFocus(rows, 0, 4, 'right')).toEqual({ row: 0, col: 4 }) // clamp power
    expect(moveClimateFocus(rows, 0, 2, 'down')).toEqual({ row: 1, col: 1 }) // relative → heat
    expect(moveClimateFocus(rows, 1, 0, 'up')).toEqual({ row: 0, col: 0 }) // cooler
    expect(moveClimateFocus(rows, 1, 2, 'down')).toEqual({ row: 2, col: 1 }) // preset:sleep
  })

  it('clamps to valid cells', () => {
    expect(clampClimateFocus(rows, 99, 99)).toEqual({ row: 2, col: 1 })
    expect(climateControlAt(rows, 0, 1)?.kind).toBe('warmer')
    expect(climateControlAt(rows, 0, 2)?.kind).toBe('fan')
    expect(climateControlAt(rows, 0, 4)?.kind).toBe('power')
  })
})
