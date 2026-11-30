import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WARN_SETTINGS,
  acknowledgeKey,
  isAcknowledged,
  problemBadge,
  problemsForEntity,
  valueHash,
  type Problem,
  type WarnSettings,
} from '../utils/problems.ts'
import type { HaEntity } from '../types.ts'
import type { HaRelatedMetric } from '../types.ts'

function entity(overrides: Partial<HaEntity> = {}): HaEntity {
  return {
    entityId: 'switch.plug',
    domain: 'switch',
    name: 'Plug',
    state: 'on',
    attributes: {},
    ...overrides,
  }
}

function related(overrides: Partial<HaRelatedMetric> & { entityId: string }): HaRelatedMetric {
  return {
    key: 'power',
    name: 'Power',
    state: '0',
    display: '0 W',
    ...overrides,
  }
}

const climate = (extras: HaEntity[] = []): HaEntity =>
  entity({
    entityId: 'climate.ac',
    domain: 'climate',
    name: 'AC',
    state: 'cool',
    extras,
  })

describe('problemsForEntity', () => {
  const now = 1_700_000_000_000
  const settings: WarnSettings = { ...DEFAULT_WARN_SETTINGS }

  it('raises filter warning for wash/replace', () => {
    const e = climate([
      entity({
        entityId: 'sensor.ac_filter_status',
        domain: 'sensor',
        name: 'Filter',
        state: 'wash',
      }),
      entity({
        entityId: 'button.ac_filter_reset',
        domain: 'button',
        name: 'Reset',
        state: 'unknown',
      }),
    ])
    const problems = problemsForEntity(e, { now, settings })
    expect(problems).toEqual([
      expect.objectContaining({
        id: 'filter',
        severity: 'warning',
        action: { kind: 'resetFilter', entityId: 'button.ac_filter_reset' },
      }),
    ])
    expect(problemsForEntity(climate(), { now, settings })).toEqual([])
  })

  it('raises unavailable after the configured delay', () => {
    const e = entity({
      state: 'unavailable',
      lastChangedMs: now - 59_000,
    })
    expect(problemsForEntity(e, { now, settings })).toEqual([])
    const late = { ...e, lastChangedMs: now - 61_000 }
    expect(problemsForEntity(late, { now, settings })).toEqual([
      expect.objectContaining({ id: 'unavailable', severity: 'warning' }),
    ])
  })

  it('raises battery warning / critical from related sensors', () => {
    const e = entity({
      entityId: 'binary_sensor.door',
      domain: 'binary_sensor',
      related: [
        related({
          entityId: 'sensor.door_battery',
          key: 'battery',
          name: 'Battery',
          state: '12',
          unit: '%',
          display: '12 %',
        }),
      ],
    })
    expect(problemsForEntity(e, { now, settings })[0]).toMatchObject({
      id: 'battery',
      severity: 'warning',
    })
    e.related![0]!.state = '4'
    expect(problemsForEntity(e, { now, settings })[0]).toMatchObject({
      id: 'battery',
      severity: 'critical',
    })
    e.related![0]!.state = '50'
    expect(problemsForEntity(e, { now, settings })).toEqual([])
  })

  it('raises door-open-too-long from binary_sensor', () => {
    const e = entity({
      entityId: 'binary_sensor.front_door',
      domain: 'binary_sensor',
      state: 'on',
      attributes: { device_class: 'door' },
      lastChangedMs: now - 14 * 60_000,
    })
    expect(problemsForEntity(e, { now, settings })).toEqual([])
    e.lastChangedMs = now - 16 * 60_000
    expect(problemsForEntity(e, { now, settings })).toEqual([
      expect.objectContaining({ id: 'doorOpen', severity: 'warning' }),
    ])
  })

  it('raises plug drawing while off from related power', () => {
    const e = entity({
      state: 'off',
      related: [
        related({
          entityId: 'sensor.plug_power',
          key: 'power',
          name: 'Power',
          state: '12',
          unit: 'W',
          display: '12 W',
        }),
      ],
    })
    expect(problemsForEntity(e, { now, settings })).toEqual([
      expect.objectContaining({ id: 'plugOffWatts', severity: 'warning' }),
    ])
    e.state = 'on'
    expect(problemsForEntity(e, { now, settings })).toEqual([])
  })

  it('skips abnormal temperature without history (spec 06)', () => {
    const e = entity({
      entityId: 'sensor.room_temp',
      domain: 'sensor',
      state: '40',
      unit: '°C',
      attributes: { device_class: 'temperature' },
    })
    expect(problemsForEntity(e, { now, settings })).toEqual([])
    expect(
      problemsForEntity(e, {
        now,
        settings,
        history: [
          { t: now - 3600_000, v: 22 },
          { t: now, v: 40 },
        ],
      })
    ).toEqual([expect.objectContaining({ id: 'abnormalTemp', severity: 'warning' })])
  })

  it('converts absolute temperature bands for °F installs', () => {
    const e = entity({
      entityId: 'sensor.room_temp',
      domain: 'sensor',
      state: '100',
      unit: '°F',
    })
    // 100 °F ≈ 37.8 °C → above 35 °C band.
    expect(
      problemsForEntity(e, {
        now,
        settings,
        tempUnit: '°F',
        history: [
          { t: now - 3600_000, v: 72 },
          { t: now, v: 100 },
        ],
      })
    ).toEqual([expect.objectContaining({ id: 'abnormalTemp' })])
    // 77 °F = 25 °C — inside the band, flat history → no problem.
    expect(
      problemsForEntity(
        { ...e, state: '77' },
        {
          now,
          settings,
          tempUnit: '°F',
          history: [
            { t: now - 3600_000, v: 77 },
            { t: now, v: 77 },
          ],
        }
      )
    ).toEqual([])
  })

  it('honors per-rule off switches and custom thresholds', () => {
    const e = entity({
      state: 'off',
      related: [
        related({
          entityId: 'sensor.plug_power',
          key: 'power',
          name: 'Power',
          state: '3',
          unit: 'W',
          display: '3 W',
        }),
      ],
    })
    expect(
      problemsForEntity(e, {
        now,
        settings: { ...settings, plugOffWatts: 2 },
      })
    ).toHaveLength(1)
    expect(
      problemsForEntity(e, {
        now,
        settings: { ...settings, enabled: { ...settings.enabled, plugOffWatts: false } },
      })
    ).toEqual([])
  })

  it('orders by severity and counts for the badge', () => {
    const e = entity({
      entityId: 'binary_sensor.door',
      domain: 'binary_sensor',
      state: 'on',
      attributes: { device_class: 'door' },
      lastChangedMs: now - 20 * 60_000,
      related: [
        related({
          entityId: 'sensor.door_battery',
          key: 'battery',
          name: 'Battery',
          state: '3',
          unit: '%',
          display: '3 %',
        }),
      ],
    })
    const problems = problemsForEntity(e, { now, settings })
    expect(problems.map((p) => p.severity)).toEqual(['critical', 'warning'])
    expect(problemBadge(problems)).toEqual({ severity: 'critical', count: 2 })
  })
})

describe('acknowledge', () => {
  it('hides a problem until the value hash changes', () => {
    const p: Problem = {
      id: 'battery',
      severity: 'warning',
      titleKey: 'problems.battery.title',
      detailKey: 'problems.battery.detail',
      detailVars: { value: 12 },
      entityId: 'binary_sensor.door',
      value: '12',
    }
    const key = acknowledgeKey(p)
    const acked = new Set([key])
    expect(isAcknowledged(p, acked)).toBe(true)
    expect(isAcknowledged({ ...p, value: '11' }, acked)).toBe(false)
    expect(valueHash(p)).toBe(key.split('::').at(-1))
  })
})
