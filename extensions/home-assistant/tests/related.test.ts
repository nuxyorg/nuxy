import { describe, it, expect } from 'vitest'
import {
  attachClimateRelated,
  climateMetricWarnings,
  climateObjectId,
  formatClimateWarningsLine,
  formatRelatedState,
  relatedClimateMetrics,
  relatedMetricLabel,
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
