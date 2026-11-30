import { describe, it, expect } from 'vitest'
import {
  DEFAULT_DOMAINS,
  parseDomainAllowlist,
  domainFromEntityId,
  filterEntities,
  actionsForDomain,
  buildServiceCall,
  climateTemperatureStep,
  nextClimateTemperature,
  climateStringList,
  formatEntityMeta,
  primaryAction,
} from '../utils/domains.ts'
import type { HaEntity } from '../types.ts'

function entity(overrides: Partial<HaEntity> & Pick<HaEntity, 'entityId' | 'domain'>): HaEntity {
  return {
    name: overrides.name ?? overrides.entityId,
    state: overrides.state ?? 'on',
    attributes: overrides.attributes ?? {},
    ...overrides,
  }
}

describe('parseDomainAllowlist', () => {
  it('returns defaults for empty / whitespace', () => {
    expect([...parseDomainAllowlist('')].sort()).toEqual([...DEFAULT_DOMAINS].sort())
    expect([...parseDomainAllowlist('  ')].sort()).toEqual([...DEFAULT_DOMAINS].sort())
    expect([...parseDomainAllowlist(null)].sort()).toEqual([...DEFAULT_DOMAINS].sort())
  })

  it('includes sensor, binary_sensor, scene, script, and media_player in the default allowlist', () => {
    expect(DEFAULT_DOMAINS.has('sensor')).toBe(true)
    expect(DEFAULT_DOMAINS.has('binary_sensor')).toBe(true)
    expect(DEFAULT_DOMAINS.has('scene')).toBe(true)
    expect(DEFAULT_DOMAINS.has('script')).toBe(true)
    expect(DEFAULT_DOMAINS.has('media_player')).toBe(true)
  })

  it('parses comma-separated domains and trims', () => {
    expect(parseDomainAllowlist(' light, Switch ,climate ')).toEqual(
      new Set(['light', 'switch', 'climate'])
    )
  })
})

describe('domainFromEntityId', () => {
  it('returns the domain prefix', () => {
    expect(domainFromEntityId('light.kitchen')).toBe('light')
    expect(domainFromEntityId('invalid')).toBe('invalid')
  })
})

describe('filterEntities', () => {
  const items = [
    entity({ entityId: 'light.kitchen', domain: 'light', name: 'Kitchen Light', state: 'on' }),
    entity({ entityId: 'switch.tapo', domain: 'switch', name: 'Tapo Plug', state: 'off' }),
    entity({ entityId: 'sensor.temp', domain: 'sensor', name: 'Temp', state: '21' }),
  ]

  it('keeps only allowlisted domains', () => {
    const filtered = filterEntities(items, new Set(['light', 'switch']))
    expect(filtered.map((e) => e.entityId)).toEqual(['light.kitchen', 'switch.tapo'])
  })

  it('keeps unavailable entities but drops unknown', () => {
    const mixed = [
      ...items,
      entity({
        entityId: 'input_boolean.demo_lamp',
        domain: 'input_boolean',
        name: 'Demo',
        state: 'unavailable',
      }),
      entity({
        entityId: 'light.ghost',
        domain: 'light',
        name: 'Ghost',
        state: 'unknown',
      }),
    ]
    expect(
      filterEntities(mixed, new Set(['light', 'switch', 'input_boolean'])).map((e) => e.entityId)
    ).toEqual(['input_boolean.demo_lamp', 'light.kitchen', 'switch.tapo'])
  })

  it('filters by name, entity id, and domain query', () => {
    const allow = new Set(['light', 'switch', 'sensor'])
    expect(filterEntities(items, allow, 'tapo').map((e) => e.entityId)).toEqual(['switch.tapo'])
    expect(filterEntities(items, allow, 'light.').map((e) => e.entityId)).toEqual(['light.kitchen'])
    expect(filterEntities(items, allow, 'sensor').map((e) => e.entityId)).toEqual(['sensor.temp'])
  })
})

describe('actionsForDomain', () => {
  it('returns toggle suite for light/switch/fan/input_boolean', () => {
    expect(actionsForDomain('light')).toEqual(['toggle', 'turnOn', 'turnOff'])
    expect(actionsForDomain('switch')).toEqual(['toggle', 'turnOn', 'turnOff'])
    expect(actionsForDomain('fan')).toEqual(['toggle', 'turnOn', 'turnOff'])
    expect(actionsForDomain('input_boolean')).toEqual(['toggle', 'turnOn', 'turnOff'])
  })

  it('returns lock actions', () => {
    expect(actionsForDomain('lock')).toEqual(['toggle', 'lock', 'unlock'])
  })

  it('returns cover actions', () => {
    expect(actionsForDomain('cover')).toEqual(['open', 'close', 'stop'])
  })

  it('returns climate warmer/cooler plus power', () => {
    expect(actionsForDomain('climate')).toEqual(['warmer', 'cooler', 'turnOn', 'turnOff'])
  })

  it('returns turnOn for scene/script and toggle-only for unknown domains', () => {
    expect(actionsForDomain('scene')).toEqual(['turnOn'])
    expect(actionsForDomain('script')).toEqual(['turnOn'])
    expect(actionsForDomain('vacuum')).toEqual(['toggle'])
  })

  it('returns no actions for read-only sensor domains', () => {
    expect(actionsForDomain('sensor')).toEqual([])
    expect(actionsForDomain('binary_sensor')).toEqual([])
  })
})

describe('buildServiceCall', () => {
  it('builds light toggle / on / off', () => {
    const light = entity({ entityId: 'light.kitchen', domain: 'light' })
    expect(buildServiceCall(light, 'toggle')).toEqual({
      domain: 'light',
      service: 'toggle',
      data: { entity_id: 'light.kitchen' },
    })
    expect(buildServiceCall(light, 'turnOn').service).toBe('turn_on')
    expect(buildServiceCall(light, 'turnOff').service).toBe('turn_off')
  })

  it('builds lock lock/unlock and toggle based on state', () => {
    const locked = entity({ entityId: 'lock.front', domain: 'lock', state: 'locked' })
    const unlocked = entity({ entityId: 'lock.front', domain: 'lock', state: 'unlocked' })
    expect(buildServiceCall(locked, 'toggle')).toEqual({
      domain: 'lock',
      service: 'unlock',
      data: { entity_id: 'lock.front' },
    })
    expect(buildServiceCall(unlocked, 'toggle').service).toBe('lock')
    expect(buildServiceCall(locked, 'lock').service).toBe('lock')
    expect(buildServiceCall(locked, 'unlock').service).toBe('unlock')
  })

  it('builds cover open/close/stop', () => {
    const cover = entity({ entityId: 'cover.garage', domain: 'cover' })
    expect(buildServiceCall(cover, 'open').service).toBe('open_cover')
    expect(buildServiceCall(cover, 'close').service).toBe('close_cover')
    expect(buildServiceCall(cover, 'stop').service).toBe('stop_cover')
  })

  it('builds media_player play/pause services', () => {
    const player = entity({
      entityId: 'media_player.lyra',
      domain: 'media_player',
      state: 'playing',
    })
    expect(buildServiceCall(player, 'toggle').service).toBe('media_play_pause')
    expect(buildServiceCall(player, 'turnOn').service).toBe('media_play')
    expect(buildServiceCall(player, 'turnOff').service).toBe('media_pause')
  })

  it('builds climate set_temperature for warmer/cooler', () => {
    const climate = entity({
      entityId: 'climate.ac',
      domain: 'climate',
      attributes: { temperature: 22, target_temp_step: 0.5 },
    })
    expect(buildServiceCall(climate, 'warmer')).toEqual({
      domain: 'climate',
      service: 'set_temperature',
      data: { entity_id: 'climate.ac', temperature: 22.5 },
    })
    expect(buildServiceCall(climate, 'cooler').data.temperature).toBe(21.5)
  })

  it('builds climate turn_on / turn_off', () => {
    const climate = entity({ entityId: 'climate.ac', domain: 'climate', state: 'heat' })
    expect(buildServiceCall(climate, 'turnOn')).toEqual({
      domain: 'climate',
      service: 'turn_on',
      data: { entity_id: 'climate.ac' },
    })
    expect(buildServiceCall(climate, 'turnOff').service).toBe('turn_off')
  })

  it('clamps warmer/cooler to min_temp / max_temp', () => {
    const climate = entity({
      entityId: 'climate.ac',
      domain: 'climate',
      attributes: { temperature: 30, target_temp_step: 1, min_temp: 16, max_temp: 30 },
    })
    expect(buildServiceCall(climate, 'warmer').data.temperature).toBe(30)
    expect(
      buildServiceCall(
        entity({
          entityId: 'climate.ac',
          domain: 'climate',
          attributes: { temperature: 16, target_temp_step: 1, min_temp: 16, max_temp: 30 },
        }),
        'cooler'
      ).data.temperature
    ).toBe(16)
  })

  it('uses homeassistant.toggle for unknown domains', () => {
    const script = entity({ entityId: 'script.goodnight', domain: 'script' })
    expect(buildServiceCall(script, 'toggle')).toEqual({
      domain: 'homeassistant',
      service: 'toggle',
      data: { entity_id: 'script.goodnight' },
    })
  })
})

describe('climate helpers', () => {
  it('reads target_temp_step or defaults to 1', () => {
    expect(climateTemperatureStep({ target_temp_step: 0.5 })).toBe(0.5)
    expect(climateTemperatureStep({})).toBe(1)
  })

  it('computes next temperature from attributes.temperature', () => {
    expect(nextClimateTemperature({ temperature: 20 }, 1)).toBe(21)
    expect(nextClimateTemperature({ temperature: 20 }, -0.5)).toBe(19.5)
  })

  it('reads string list attributes for modes', () => {
    expect(climateStringList({ hvac_modes: ['off', 'heat', 'cool'] }, 'hvac_modes')).toEqual([
      'off',
      'heat',
      'cool',
    ])
    expect(climateStringList({ fan_modes: 'auto' }, 'fan_modes')).toEqual([])
    expect(climateStringList({}, 'preset_modes')).toEqual([])
  })

  it('primaryAction is null for climate (Enter opens detail)', () => {
    expect(primaryAction(entity({ entityId: 'climate.ac', domain: 'climate' }))).toBeNull()
  })

  it('primaryAction is null for sensors (read-only tiles)', () => {
    expect(
      primaryAction(entity({ entityId: 'sensor.t', domain: 'sensor', state: '21' }))
    ).toBeNull()
    expect(
      primaryAction(
        entity({ entityId: 'binary_sensor.door', domain: 'binary_sensor', state: 'off' })
      )
    ).toBeNull()
  })
})

describe('formatEntityMeta', () => {
  it('shows sensor value and unit without a domain prefix', () => {
    expect(
      formatEntityMeta(
        entity({
          entityId: 'sensor.t',
          domain: 'sensor',
          state: '21.5',
          unit: '°C',
        })
      )
    ).toBe('21.5 °C')
  })

  it('shows door binary_sensor as open/closed', () => {
    expect(
      formatEntityMeta(
        entity({
          entityId: 'binary_sensor.contact_sensor',
          domain: 'binary_sensor',
          state: 'off',
          attributes: { device_class: 'door' },
        })
      )
    ).toBe('closed')
    expect(
      formatEntityMeta(
        entity({
          entityId: 'binary_sensor.contact_sensor',
          domain: 'binary_sensor',
          state: 'on',
          attributes: { device_class: 'door' },
        })
      )
    ).toBe('open')
  })

  it('shows climate current and target temps when present', () => {
    expect(
      formatEntityMeta(
        entity({
          entityId: 'climate.ac',
          domain: 'climate',
          state: 'cool',
          unit: '°C',
          attributes: { current_temperature: 26, temperature: 24 },
        })
      )
    ).toBe('climate · cool · 26→24 °C')
  })
})
