import { describe, it, expect } from 'vitest'
import {
  attachClimateExtras,
  groupClimateDevices,
  entityMatchesQuery,
  patchEntity,
} from '../utils/grouping.ts'
import type { HaEntity } from '../types.ts'

function entity(partial: Partial<HaEntity> & Pick<HaEntity, 'entityId' | 'domain'>): HaEntity {
  return {
    name: partial.name ?? partial.entityId,
    state: partial.state ?? 'off',
    attributes: partial.attributes ?? {},
    ...partial,
  }
}

const bedroomAc = entity({
  entityId: 'climate.bedroom_ac',
  domain: 'climate',
  name: 'Bedroom AC',
  state: 'cool',
})
const salonAc = entity({
  entityId: 'climate.salon_ac',
  domain: 'climate',
  name: 'Salon AC',
  state: 'off',
})
const bedroomDisplay = entity({
  entityId: 'switch.bedroom_ac_display',
  domain: 'switch',
  name: 'Bedroom AC Display',
  state: 'on',
})
const salonLight = entity({
  entityId: 'light.salon_ac_light',
  domain: 'light',
  name: 'Salon AC Light',
})
const kitchen = entity({ entityId: 'light.kitchen', domain: 'light', name: 'Air Lamp' })
const desk = entity({ entityId: 'switch.desk', domain: 'switch', name: 'Zz Desk' })

describe('groupClimateDevices', () => {
  it('puts all climate entities first, keeping their relative order', () => {
    const out = groupClimateDevices([kitchen, bedroomAc, desk, salonAc])
    expect(out.map((e) => e.entityId)).toEqual([
      'climate.bedroom_ac',
      'climate.salon_ac',
      'light.kitchen',
      'switch.desk',
    ])
  })

  it('folds same-device controllable siblings into the climate card', () => {
    const out = groupClimateDevices([kitchen, bedroomAc, bedroomDisplay, salonLight, salonAc, desk])
    expect(out.map((e) => e.entityId)).toEqual([
      'climate.bedroom_ac',
      'climate.salon_ac',
      'light.kitchen',
      'switch.desk',
    ])
    expect(out[0]!.linked?.map((e) => e.entityId)).toEqual(['switch.bedroom_ac_display'])
    expect(out[0]!.linked?.[0]?.name).toBe('Display')
    expect(out[1]!.linked?.map((e) => e.entityId)).toEqual(['light.salon_ac_light'])
  })

  it('leaves siblings standalone when their climate is not in the list', () => {
    const out = groupClimateDevices([bedroomDisplay, kitchen])
    expect(out.map((e) => e.entityId)).toEqual(['switch.bedroom_ac_display', 'light.kitchen'])
  })

  it('does not fold other climates or non-toggle domains', () => {
    const lock = entity({ entityId: 'lock.bedroom_ac_child', domain: 'lock', name: 'Child lock' })
    const out = groupClimateDevices([bedroomAc, lock])
    expect(out.map((e) => e.entityId)).toEqual(['climate.bedroom_ac', 'lock.bedroom_ac_child'])
    expect(out[0]!.linked).toBeUndefined()
  })
})

describe('entityMatchesQuery', () => {
  it('matches a climate through its linked controls', () => {
    const [ac] = groupClimateDevices([bedroomAc, bedroomDisplay])
    expect(entityMatchesQuery(ac!, 'display')).toBe(true)
    expect(entityMatchesQuery(ac!, 'kitchen')).toBe(false)
  })
})

describe('patchEntity', () => {
  it('patches nested linked entities', () => {
    const grouped = groupClimateDevices([bedroomAc, bedroomDisplay, kitchen])
    const out = patchEntity(grouped, 'switch.bedroom_ac_display', { state: 'off' })
    expect(out[0]!.linked?.[0]?.state).toBe('off')
    expect(out[0]).not.toBe(grouped[0])
    expect(out[1]).toBe(grouped[1])
  })

  it('patches top-level entities and merges attributes', () => {
    const out = patchEntity([bedroomAc], 'climate.bedroom_ac', { attributes: { temperature: 21 } })
    expect(out[0]!.attributes.temperature).toBe(21)
  })
})

describe('attachClimateExtras', () => {
  const extraSwitch = entity({
    entityId: 'switch.bedroom_ac_auto_dry',
    domain: 'switch',
    name: 'AC Auto dry',
  })
  const extraSelect = entity({
    entityId: 'select.bedroom_ac_vertical_airflow',
    domain: 'select',
    name: 'AC Vertical airflow',
  })
  const rawStatus = entity({
    entityId: 'sensor.bedroom_ac_smartthings_status',
    domain: 'sensor',
    name: 'AC SmartThings status',
  })
  const other = entity({ entityId: 'select.salon_ac_vertical_airflow', domain: 'select' })
  const ids = new Set([extraSwitch, extraSelect, rawStatus, other].map((e) => e.entityId))

  it("attaches only this AC's extras, without the raw status dump", () => {
    const [ac] = attachClimateExtras(
      [bedroomAc, kitchen],
      [bedroomAc, extraSwitch, extraSelect, rawStatus, other, kitchen],
      ids
    )
    expect(ac!.extras?.map((e) => e.entityId)).toEqual([
      'switch.bedroom_ac_auto_dry',
      'select.bedroom_ac_vertical_airflow',
    ])
  })

  it('patchEntity reaches extras', () => {
    const list = attachClimateExtras([bedroomAc], [bedroomAc, extraSelect], ids)
    const out = patchEntity(list, 'select.bedroom_ac_vertical_airflow', { state: 'fixed' })
    expect(out[0]!.extras?.[0]?.state).toBe('fixed')
  })
})
