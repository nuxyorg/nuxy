import { describe, it, expect } from 'vitest'
import {
  attachClimateRelated,
  attachRelatedMetrics,
  climateMetricWarnings,
  climateObjectId,
  formatClimateWarningsLine,
  formatRelatedState,
  relatedClimateMetrics,
  relatedDetailRows,
  relatedMetricLabel,
  relatedMetricsFor,
  switchRelatedSummary,
} from '../utils/related.ts'
import type { HaEntity, HaRelatedMetric } from '../types.ts'

function entity(partial: Partial<HaEntity> & Pick<HaEntity, 'entityId' | 'domain'>): HaEntity {
  return {
    name: partial.name ?? partial.entityId,
    state: partial.state ?? '0',
    attributes: partial.attributes ?? {},
    ...partial,
  }
}

const climate = entity({
  entityId: 'climate.bedroom_ac',
  domain: 'climate',
  name: 'AC',
  state: 'heat',
})

const all: HaEntity[] = [
  climate,
  entity({
    entityId: 'sensor.bedroom_ac_pm10',
    domain: 'sensor',
    name: 'AC PM10',
    state: '69',
    unit: 'µg/m³',
  }),
  entity({
    entityId: 'sensor.bedroom_ac_air_quality',
    domain: 'sensor',
    name: 'AC Air quality',
    state: '3',
    unit: 'CAQI',
  }),
  entity({
    entityId: 'sensor.bedroom_ac_humidity',
    domain: 'sensor',
    name: 'AC Humidity',
    state: '38',
    unit: '%',
  }),
  entity({
    entityId: 'sensor.other_room_temp',
    domain: 'sensor',
    name: 'Other',
    state: '20',
    unit: '°C',
  }),
  entity({
    entityId: 'sensor.bedroom_ac_broken',
    domain: 'sensor',
    name: 'AC Broken',
    state: 'unavailable',
  }),
]

describe('relatedClimateMetrics', () => {
  it('keeps object id helpers stable', () => {
    expect(climateObjectId('climate.bedroom_ac')).toBe('bedroom_ac')
    expect(relatedMetricLabel('AC', 'AC Air quality')).toBe('Air quality')
    expect(formatRelatedState('241.229', 'kWh')).toBe('241.23 kWh')
  })

  it('collects ordered sibling sensors and strips the climate name', () => {
    const related = relatedClimateMetrics(climate, all)
    expect(related.map((m) => m.key)).toEqual(['air_quality', 'pm10', 'humidity'])
    expect(related[0]).toMatchObject({
      name: 'Air quality',
      display: '3 CAQI',
    })
  })

  it('attaches related only onto climate entities', () => {
    const listed = [climate, entity({ entityId: 'light.kitchen', domain: 'light', state: 'on' })]
    const out = attachClimateRelated(listed, all)
    expect(out[0]?.related?.map((m) => m.key)).toEqual(['air_quality', 'pm10', 'humidity'])
    expect(out[1]?.related).toBeUndefined()
  })
})

describe('attachRelatedMetrics', () => {
  const cloudbox = entity({
    entityId: 'switch.cloudbox',
    domain: 'switch',
    name: 'Cloudbox',
    state: 'on',
  })
  const power = entity({
    entityId: 'sensor.cloudbox_power',
    domain: 'sensor',
    name: 'Cloudbox Power',
    state: '146.6',
    unit: 'W',
  })
  const today = entity({
    entityId: 'sensor.cloudbox_energy_today',
    domain: 'sensor',
    name: 'Cloudbox Energy Today',
    state: '86',
    unit: 'Wh',
  })
  const month = entity({
    entityId: 'sensor.cloudbox_energy_month',
    domain: 'sensor',
    name: 'Cloudbox Energy Month',
    state: '51500',
    unit: 'Wh',
  })
  const signal = entity({
    entityId: 'sensor.cloudbox_signal',
    domain: 'sensor',
    name: 'Cloudbox Signal',
    state: '-71',
    unit: 'dBm',
  })
  const door = entity({
    entityId: 'binary_sensor.contact_sensor',
    domain: 'binary_sensor',
    name: 'Contact Sensor',
    state: 'off',
    attributes: { device_class: 'door' },
  })
  const doorSignal = entity({
    entityId: 'sensor.contact_sensor_signal',
    domain: 'sensor',
    name: 'Contact Sensor Signal',
    state: '-18',
    unit: 'dBm',
  })
  const hubFw = entity({
    entityId: 'sensor.tapo_hub_firmware',
    domain: 'sensor',
    name: 'Tapo Hub Firmware',
    state: '1.7.10',
  })

  it('folds plug sensors onto the switch and drops them from the list', () => {
    const listed = [cloudbox, power, today, month, signal, hubFw]
    const out = attachRelatedMetrics(listed, listed)
    expect(out.map((e) => e.entityId)).toEqual(['switch.cloudbox', 'sensor.tapo_hub_firmware'])
    expect(out[0]?.related?.map((m) => m.key)).toEqual([
      'power',
      'energy_today',
      'energy_month',
      'signal',
    ])
    expect(switchRelatedSummary(out[0]!)).toBe('146.6 W · 86 Wh')
    expect(relatedDetailRows(out[0]!)).toEqual([
      { key: 'power', name: 'Power', display: '146.6 W' },
      { key: 'energy_today', name: 'Energy Today', display: '86 Wh' },
      { key: 'energy_month', name: 'Energy Month', display: '51.5 kWh' },
      { key: 'signal', name: 'Signal', display: '-71 dBm' },
    ])
  })

  it('folds contact signal onto the door binary_sensor', () => {
    const listed = [door, doorSignal]
    const out = attachRelatedMetrics(listed, listed)
    expect(out.map((e) => e.entityId)).toEqual(['binary_sensor.contact_sensor'])
    expect(relatedMetricsFor(door, listed).map((m) => m.key)).toEqual(['signal'])
    expect(relatedDetailRows(out[0]!)).toEqual([
      { key: 'signal', name: 'Signal', display: '-18 dBm' },
    ])
  })
})

function metric(
  partial: Partial<HaRelatedMetric> & Pick<HaRelatedMetric, 'key' | 'state'>
): HaRelatedMetric {
  return {
    entityId: partial.entityId ?? `sensor.${partial.key}`,
    name: partial.name ?? partial.key,
    unit: partial.unit,
    display: partial.display ?? formatRelatedState(partial.state, partial.unit),
    ...partial,
  }
}

describe('climateMetricWarnings', () => {
  it('flags elevated PM numbers and unhealthy enum states, not moderate', () => {
    const warnings = climateMetricWarnings([
      metric({ key: 'pm2_5', name: 'PM2.5', state: '54', unit: 'µg/m³' }),
      metric({ key: 'pm10', name: 'PM10', state: '20', unit: 'µg/m³' }),
      metric({ key: 'pm2_5_health', name: 'PM2.5 health', state: 'unhealthy' }),
      metric({ key: 'pm10_health_concern', name: 'PM10 health', state: 'moderate' }),
      metric({ key: 'air_quality', name: 'Air quality', state: '3', unit: 'CAQI' }),
      metric({ key: 'energy', name: 'Energy', state: '241', unit: 'kWh' }),
    ])
    expect(warnings.map((w) => w.key)).toEqual(['pm2_5', 'pm2_5_health'])
    expect(formatClimateWarningsLine(warnings)).toContain('unhealthy')
  })

  it('returns nothing when air looks fine or only moderate', () => {
    expect(
      climateMetricWarnings([
        metric({ key: 'pm2_5', name: 'PM2.5', state: '8', unit: 'µg/m³' }),
        metric({ key: 'pm10_health', name: 'PM10 health', state: 'moderate' }),
        metric({ key: 'humidity', name: 'Humidity', state: '40', unit: '%' }),
      ])
    ).toEqual([])
  })
})
