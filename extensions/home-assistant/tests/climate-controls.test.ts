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
      preset_modes: ['none', 'sleep', 'quiet'],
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
  const ids = (rows: ReturnType<typeof buildClimateControlRows>) =>
    rows.map((r) => r.map((c) => c.id))

  it('follows the card: header toolbar + power, temperature, fan row, modes, preset cards', () => {
    expect(ids(buildClimateControlRows(climate()))).toEqual([
      ['power'],
      ['temp'],
      ['fan:low', 'fan:auto'],
      ['hvac:cool', 'hvac:heat'],
      ['preset:sleep', 'preset:quiet'],
    ])
  })

  it('puts same-device switches in the header toolbar, before power', () => {
    const rows = buildClimateControlRows(
      climate({
        linked: [
          {
            entityId: 'switch.ac_display',
            domain: 'switch',
            name: 'Display',
            state: 'on',
            attributes: {},
          },
        ],
      })
    )
    expect(rows[0]).toEqual([
      { id: 'linked:switch.ac_display', kind: 'linked', entityId: 'switch.ac_display' },
      { id: 'power', kind: 'power' },
    ])
  })

  it('shows only the presets the current mode allows (Samsung purify → WindFree)', () => {
    const rows = buildClimateControlRows(
      climate({
        state: 'fan_only',
        attributes: {
          hvac_modes: ['off', 'cool', 'fan_only'],
          fan_modes: [],
          preset_modes: ['none', 'quiet', 'wind_free', 'dry_comfort'],
        },
      })
    )
    expect(rows.at(-1)).toEqual([{ id: 'preset:wind_free', kind: 'preset', mode: 'wind_free' }])
  })

  it('is just the header while off', () => {
    expect(ids(buildClimateControlRows(climate({ state: 'off' })))).toEqual([['power']])
  })

  it('filter alert: under the gauge while on, first in the header while off', () => {
    const wash = climate({
      extras: [
        {
          entityId: 'sensor.ac_filter_status',
          domain: 'sensor',
          name: 'Filter',
          state: 'wash',
          attributes: {},
        },
        {
          entityId: 'button.ac_filter_reset',
          domain: 'button',
          name: 'Reset',
          state: 'unknown',
          attributes: {},
        },
      ],
    })
    const withProblems = {
      ...wash,
      problems: [
        {
          id: 'filter' as const,
          severity: 'warning' as const,
          titleKey: 'problems.filter.title',
          detailKey: 'problems.filter.detail',
          entityId: wash.entityId,
          value: 'wash',
        },
      ],
    }
    const on = ids(buildClimateControlRows(withProblems))
    expect(on[0]).toEqual(['power'])
    expect(on[on.findIndex((r) => r.includes('temp')) + 1]).toEqual(['problems'])
    // Off (small card): header icon (and filter_reset does not go under More).
    expect(ids(buildClimateControlRows({ ...withProblems, state: 'off' }))).toEqual([
      ['problems', 'power'],
    ])
  })

  it('keeps power + temp when mode lists are empty', () => {
    const rows = buildClimateControlRows(
      climate({ attributes: { hvac_modes: [], fan_modes: [], preset_modes: [] } })
    )
    expect(ids(rows)).toEqual([['power'], ['temp']])
  })
})

describe('moveClimateFocus', () => {
  const rows = buildClimateControlRows(climate())

  it('moves between rows by relative position and clamps at the edges', () => {
    // rows: [power], [temp], [fan:low, fan:auto], [hvac:cool, hvac:heat], [preset:sleep, preset:quiet]
    expect(moveClimateFocus(rows, 1, 0, 'down')).toEqual({ row: 2, col: 0 }) // fan:low
    expect(moveClimateFocus(rows, 2, 0, 'right')).toEqual({ row: 2, col: 1 }) // fan:auto
    expect(moveClimateFocus(rows, 2, 1, 'right')).toEqual({ row: 2, col: 1 }) // clamp
    expect(moveClimateFocus(rows, 2, 1, 'down')).toEqual({ row: 3, col: 1 }) // hvac:heat
    expect(moveClimateFocus(rows, 0, 0, 'up')).toEqual({ row: 0, col: 0 })
  })

  it('clamps to valid cells', () => {
    expect(clampClimateFocus(rows, 99, 99)).toEqual({ row: 4, col: 1 })
    expect(climateControlAt(rows, 1, 0)?.kind).toBe('temp')
    expect(climateControlAt(rows, 2, 0)?.kind).toBe('fan')
    expect(climateControlAt(rows, 0, 0)?.kind).toBe('power')
    expect(climateControlAt(rows, 4, 0)?.kind).toBe('preset')
  })
})
