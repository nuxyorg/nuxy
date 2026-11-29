import { describe, it, expect } from 'vitest'
import {
  airflowModel,
  airflowPadHull,
  availablePresets,
  columnInHorizontalSwingRange,
  extrasByKey,
  filterAlert,
  horizontalSwingSide,
  moreGroups,
  motionWindModel,
  nextSelectOption,
  outdoorTemperature,
} from '../utils/ac-extras.ts'
import type { AirflowAxis } from '../utils/ac-extras.ts'
import type { HaEntity } from '../types.ts'

function ent(entityId: string, state: string, attributes: Record<string, unknown> = {}): HaEntity {
  return {
    entityId,
    domain: entityId.split('.')[0]!,
    name: entityId,
    state,
    attributes,
  }
}

function ac(extras: HaEntity[]): HaEntity {
  return {
    entityId: 'climate.bedroom_ac',
    domain: 'climate',
    name: 'AC',
    state: 'heat',
    attributes: {},
    extras,
  }
}

const airflow = [
  ent('select.bedroom_ac_vertical_airflow', 'fixed', { options: ['swing', 'fixed'] }),
  ent('select.bedroom_ac_vertical_position', '3', { options: ['1', '2', '3', '4', '5', '6'] }),
  ent('select.bedroom_ac_horizontal_airflow', 'swing', { options: ['swing', 'fixed'] }),
  ent('select.bedroom_ac_horizontal_position', '2', { options: ['1', '2', '3', '4', '5'] }),
  ent('select.bedroom_ac_horizontal_swing_range', 'all', { options: ['all', 'left', 'right'] }),
]

describe('extrasByKey', () => {
  it('keys extras by their suffix after the climate object id', () => {
    const keys = [...extrasByKey(ac(airflow)).keys()]
    expect(keys).toContain('vertical_airflow')
    expect(keys).toContain('horizontal_swing_range')
  })
})

describe('airflowModel', () => {
  it('reads both axes with their positions and the swing range', () => {
    const m = airflowModel(ac(airflow))!
    expect(m.vertical).toMatchObject({
      fixed: true,
      position: '3',
      positions: ['1', '2', '3', '4', '5', '6'],
      modeEntityId: 'select.bedroom_ac_vertical_airflow',
      positionEntityId: 'select.bedroom_ac_vertical_position',
    })
    expect(m.horizontal).toMatchObject({ fixed: false, position: '2' })
    expect(m.swingRange).toMatchObject({ value: 'all', options: ['all', 'left', 'right'] })
  })

  it('is null without the air-flow entities', () => {
    expect(airflowModel(ac([]))).toBeNull()
  })
})

describe('horizontalSwingSide', () => {
  it('keeps left/right and falls back to all', () => {
    expect(horizontalSwingSide('left')).toBe('left')
    expect(horizontalSwingSide('right')).toBe('right')
    expect(horizontalSwingSide('all')).toBe('all')
    expect(horizontalSwingSide(null)).toBe('all')
    expect(horizontalSwingSide('weird')).toBe('all')
  })
})

describe('columnInHorizontalSwingRange', () => {
  it('lights the left half, right half, or every column', () => {
    // 5 columns → left 0–2, right 2–4 (middle shared)
    expect([0, 1, 2, 3, 4].map((i) => columnInHorizontalSwingRange(i, 5, 'all'))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    expect([0, 1, 2, 3, 4].map((i) => columnInHorizontalSwingRange(i, 5, 'left'))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
    expect([0, 1, 2, 3, 4].map((i) => columnInHorizontalSwingRange(i, 5, 'right'))).toEqual([
      false,
      false,
      true,
      true,
      true,
    ])
  })
})

describe('airflowPadHull', () => {
  const rows = ['1', '2', '3', '4', '5', '6']
  const cols = ['1', '2', '3', '4', '5']
  const axis = (fixed: boolean, position: string | null): AirflowAxis => ({
    fixed,
    position,
    positions: fixed ? (position === null ? [] : [position]) : [],
    modeEntityId: 'select.x',
    positionEntityId: 'select.y',
  })

  it('circles a single locked cell', () => {
    expect(airflowPadHull(rows, cols, axis(true, '2'), axis(true, '4'), 'all')).toEqual({
      rowStart: 2,
      rowEnd: 3,
      colStart: 4,
      colEnd: 5,
      single: true,
    })
  })

  it('wraps a swinging axis (and left/right range)', () => {
    // Vertical locked on row 3, horizontal swings all → one full row
    expect(airflowPadHull(rows, cols, axis(true, '3'), axis(false, '2'), 'all')).toEqual({
      rowStart: 3,
      rowEnd: 4,
      colStart: 1,
      colEnd: 6,
      single: false,
    })
    // Horizontal right half only
    expect(airflowPadHull(rows, cols, axis(true, '3'), axis(false, '2'), 'right')).toEqual({
      rowStart: 3,
      rowEnd: 4,
      colStart: 3,
      colEnd: 6,
      single: false,
    })
    // Horizontal left half only
    expect(airflowPadHull(rows, cols, axis(true, '3'), axis(false, '2'), 'left')).toEqual({
      rowStart: 3,
      rowEnd: 4,
      colStart: 1,
      colEnd: 4,
      single: false,
    })
    // Vertical swings, horizontal locked on col 2 → one full column
    expect(airflowPadHull(rows, cols, axis(false, '1'), axis(true, '2'), 'all')).toEqual({
      rowStart: 1,
      rowEnd: 7,
      colStart: 2,
      colEnd: 3,
      single: false,
    })
    // Both swing → whole pad
    expect(airflowPadHull(rows, cols, axis(false, '1'), axis(false, '1'), 'all')).toEqual({
      rowStart: 1,
      rowEnd: 7,
      colStart: 1,
      colEnd: 6,
      single: false,
    })
  })

  it('is null when a locked axis has no matching position', () => {
    expect(airflowPadHull(rows, cols, axis(true, '99'), axis(true, '1'), 'all')).toBeNull()
  })
})

describe('motionWindModel', () => {
  it('marks modes the current HVAC mode does not offer', () => {
    const m = motionWindModel(
      ac([
        ent('select.bedroom_ac_ai_motion_wind', 'off', {
          options: ['off', 'surround', 'longReach', 'windFree'],
          available_options: ['surround', 'off'],
        }),
      ])
    )!
    expect(m.options).toEqual([
      { mode: 'off', allowed: true, active: true },
      { mode: 'surround', allowed: true, active: false },
      { mode: 'longReach', allowed: false, active: false },
      { mode: 'windFree', allowed: false, active: false },
    ])
  })
})

describe('availablePresets', () => {
  it('reads the presets the device allows right now', () => {
    expect(
      availablePresets(
        ac([
          ent('sensor.bedroom_ac_available_presets', 'none,quiet', { presets: ['none', 'quiet'] }),
        ])
      )
    ).toEqual(['none', 'quiet'])
    expect(availablePresets(ac([]))).toBeNull()
  })
})

describe('outdoorTemperature / filterAlert', () => {
  it('reads the outdoor temperature', () => {
    expect(
      outdoorTemperature(
        ac([ent('sensor.bedroom_ac_outdoor_temperature', '12', { unit_of_measurement: '°C' })])
      )
    ).toEqual({ value: 12, unit: '°C' })
  })

  it('raises a filter alert only for wash/replace', () => {
    const wash = ac([
      ent('sensor.bedroom_ac_filter_status', 'wash'),
      ent('sensor.bedroom_ac_filter_usage', '100'),
      ent('button.bedroom_ac_filter_reset', 'unknown'),
    ])
    expect(filterAlert(wash)).toEqual({
      status: 'wash',
      usage: 100,
      resetEntityId: 'button.bedroom_ac_filter_reset',
    })
    expect(filterAlert(ac([ent('sensor.bedroom_ac_filter_status', 'normal')]))).toBeNull()
  })
})

describe('moreGroups', () => {
  it('groups known settings in order and skips missing ones', () => {
    const groups = moreGroups(
      ac([
        ent('switch.bedroom_ac_motion_detection', 'on'),
        ent('select.bedroom_ac_motion_wind_direction', 'indirect'),
        ent('switch.bedroom_ac_auto_dry', 'off'),
        ent('number.bedroom_ac_room_size', '16.5'),
        ent('sensor.bedroom_ac_smartthings_status', '75'),
      ])
    )
    expect(groups.map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([
      ['cleaning', ['auto_dry']],
      ['sensing', ['motion_detection', 'motion_wind_direction']],
      ['room', ['room_size']],
    ])
  })

  it('keeps filter_reset in More only when there is no alert Reset link', () => {
    const idle = ac([
      ent('switch.bedroom_ac_auto_dry', 'off'),
      ent('button.bedroom_ac_filter_reset', 'unknown'),
    ])
    expect(moreGroups(idle).map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([
      ['cleaning', ['auto_dry', 'filter_reset']],
    ])

    const wash = ac([
      ent('sensor.bedroom_ac_filter_status', 'wash'),
      ent('switch.bedroom_ac_auto_dry', 'off'),
      ent('button.bedroom_ac_filter_reset', 'unknown'),
    ])
    expect(moreGroups(wash).map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([
      ['cleaning', ['auto_dry']],
    ])
  })
})

describe('nextSelectOption', () => {
  it('cycles through the options', () => {
    const e = ent('select.x', 'b', { options: ['a', 'b', 'c'] })
    expect(nextSelectOption(e)).toBe('c')
    expect(nextSelectOption({ ...e, state: 'c' })).toBe('a')
  })
})
