import { describe, it, expect } from 'vitest'
import { buildEvalItem, matchEntities, parseCommand } from '../utils/omnibar.ts'
import {
  isHaRecentQuery,
  pushRecentCommand,
  recentCommandsToEvalItems,
} from '../utils/recent-commands.ts'
import type { HaEntity } from '../types.ts'

function entity(entityId: string, name: string, state = 'off'): HaEntity {
  return { entityId, domain: entityId.split('.')[0]!, name, state, attributes: {} }
}

const ENTITIES: HaEntity[] = [
  entity('light.bedroom', 'Bedroom Light', 'on'),
  entity('light.kitchen', 'Kitchen Light'),
  entity('switch.bedroom_fan_plug', 'Bedroom Fan Plug'),
  entity('climate.ac', 'AC', 'cool'),
  entity('lock.front', 'Front Door', 'locked'),
]

const t = (key: string): string => key

describe('matchEntities', () => {
  it('matches a multi-word name', () => {
    const m = matchEntities(ENTITIES, 'bedroom light')
    expect(m[0]?.entity.entityId).toBe('light.bedroom')
  })

  it('matches words in any order and across name/domain', () => {
    expect(matchEntities(ENTITIES, 'light bedroom').map((x) => x.entity.entityId)).toEqual([
      'light.bedroom',
    ])
  })

  it('is case-insensitive and matches entity ids', () => {
    expect(matchEntities(ENTITIES, 'TAPO').length).toBe(0)
    expect(matchEntities(ENTITIES, 'bedroom_fan').map((x) => x.entity.entityId)).toEqual([
      'switch.bedroom_fan_plug',
    ])
  })

  it('ignores queries shorter than 2 characters', () => {
    expect(matchEntities(ENTITIES, '')).toEqual([])
    expect(matchEntities(ENTITIES, ' b ')).toEqual([])
  })

  it('ranks an exact name match above partial matches', () => {
    const prefix = matchEntities(ENTITIES, 'bedroom')
    expect(prefix.map((x) => x.entity.entityId)).toEqual([
      'switch.bedroom_fan_plug',
      'light.bedroom',
    ])
    const exact = matchEntities(ENTITIES, 'bedroom light')[0]!
    const partial = matchEntities(ENTITIES, 'light')[0]!
    expect(exact.confidence).toBe(0.9)
    expect(exact.confidence).toBeGreaterThan(prefix[0]!.confidence)
    expect(prefix[0]!.confidence).toBeGreaterThan(partial.confidence)
  })

  it('caps the number of results', () => {
    const many = Array.from({ length: 20 }, (_, i) => entity(`light.l${i}`, `Lamp ${i}`))
    expect(matchEntities(many, 'lamp').length).toBe(5)
  })
})

describe('buildEvalItem', () => {
  it('toggles toggleable domains from the omnibar', () => {
    const item = buildEvalItem(ENTITIES[0]!, 0.9, t)
    expect(item.title).toBe('Bedroom Light')
    expect(item.execute).toEqual({ channel: 'ha:toggle', payload: { entityId: 'light.bedroom' } })
    expect(item.toolQuery).toBe('Bedroom Light')
    expect(item.confidence).toBe(0.9)
  })

  it('toggles locks', () => {
    const item = buildEvalItem(ENTITIES[4]!, 0.6, t)
    expect(item.execute.channel).toBe('ha:toggle')
  })

  it('opens the tool for climate entities', () => {
    const item = buildEvalItem(ENTITIES[3]!, 0.6, t)
    expect(item.execute).toEqual({ channel: 'ha:open', payload: { query: 'AC' } })
  })
})

describe('parseCommand', () => {
  const climate = entity('climate.salon_ac', 'Salon AC', 'cool')
  climate.attributes = {
    temperature: 22,
    min_temp: 16,
    max_temp: 30,
    hvac_modes: ['off', 'cool', 'heat'],
  }
  climate.unit = '°C'
  const lamp = entity('light.desk', 'Desk Lamp', 'on')
  lamp.attributes = { brightness: 128 }
  const plug = entity('switch.plug', 'Priz', 'off')
  const door = entity('binary_sensor.door', 'Kapı', 'off')
  door.attributes = { device_class: 'door' }
  const pool = [climate, lamp, plug, door]

  const tEn = (key: string, params?: Record<string, string | number>): string => {
    const map: Record<string, string> = {
      'omnibar.setTemp': `Set ${params?.name} to ${params?.temp}`,
      'omnibar.turnOff': `Turn off ${params?.name}`,
      'omnibar.turnOn': `Turn on ${params?.name}`,
      'omnibar.setMode': `Set ${params?.name} to ${params?.mode}`,
      'omnibar.setBrightness': `Set ${params?.name} brightness to ${params?.pct} %`,
      'omnibar.openTool': `${params?.name} · ${params?.state}`,
      'omnibar.clamped': `Clamped to ${params?.value}`,
      'omnibar.runScene': `Run ${params?.name}`,
    }
    return map[key] ?? key
  }

  it('parses temperature set for climate', () => {
    const items = parseCommand('salon ac 24', pool, tEn)
    expect(items[0]?.title).toMatch(/24/)
    expect(items[0]?.execute).toEqual({
      channel: 'ha:command',
      payload: {
        entityId: 'climate.salon_ac',
        domain: 'climate',
        service: 'set_temperature',
        data: { temperature: 24 },
      },
    })
  })

  it('parses off / on keywords in en and tr', () => {
    expect(parseCommand('salon ac off', pool, tEn)[0]?.execute).toMatchObject({
      channel: 'ha:command',
      payload: { service: 'turn_off' },
    })
    expect(parseCommand('priz aç', [plug], tEn)[0]?.execute).toMatchObject({
      payload: { service: 'turn_on' },
    })
    expect(parseCommand('salon ac kapat', pool, tEn)[0]?.execute).toMatchObject({
      payload: { service: 'turn_off' },
    })
  })

  it('parses hvac mode and brightness percent', () => {
    expect(parseCommand('salon ac cool', pool, tEn)[0]?.execute).toMatchObject({
      payload: { service: 'set_hvac_mode', data: { hvac_mode: 'cool' } },
    })
    expect(parseCommand('desk lamp 40%', pool, tEn)[0]?.execute).toMatchObject({
      payload: { service: 'turn_on', data: { brightness_pct: 40 } },
    })
  })

  it('clamps out-of-range temperatures', () => {
    const item = parseCommand('salon ac 99', pool, tEn)[0]!
    expect(item.execute).toMatchObject({
      payload: { data: { temperature: 30 } },
    })
    expect(item.subtitle.toLowerCase()).toMatch(/clamp|30/)
  })

  it('opens the tool for read-only sensors without a command verb', () => {
    const item = parseCommand('kapı', [door], tEn)[0]!
    expect(item.execute.channel).toBe('ha:open')
  })

  it('requires full unlock / open keywords for lock and cover', () => {
    const lock = entity('lock.front', 'Front', 'locked')
    const cover = entity('cover.blind', 'Blind', 'closed')
    expect(parseCommand('front un', [lock], tEn)[0]?.execute.channel).not.toBe('ha:command')
    expect(parseCommand('front unlock', [lock], tEn)[0]?.execute).toMatchObject({
      payload: { service: 'unlock' },
    })
    expect(parseCommand('blind open', [cover], tEn)[0]?.execute).toMatchObject({
      payload: { service: 'open_cover' },
    })
  })

  it('runs scenes and scripts by full name', () => {
    const scene = entity('scene.film_mode', 'Film mode')
    const script = entity('script.goodnight', 'Goodnight')
    const film = parseCommand('film mode', [scene, lamp], tEn)[0]!
    expect(film.title).toMatch(/Film mode/i)
    expect(film.execute).toEqual({
      channel: 'ha:command',
      payload: { entityId: 'scene.film_mode', domain: 'scene', service: 'turn_on' },
    })
    expect(parseCommand('goodnight', [script], tEn)[0]?.execute).toMatchObject({
      payload: { domain: 'script', service: 'turn_on' },
    })
  })
})

describe('recent commands', () => {
  it('recognises the ha shortcut query', () => {
    expect(isHaRecentQuery('ha')).toBe(true)
    expect(isHaRecentQuery('Home Assistant')).toBe(true)
    expect(isHaRecentQuery('salon ac')).toBe(false)
  })

  it('keeps the last five unique commands newest-first', () => {
    let list: ReturnType<typeof pushRecentCommand> = []
    for (let i = 0; i < 6; i++) {
      list = pushRecentCommand(list, {
        title: `Cmd ${i}`,
        entityId: `light.l${i}`,
        domain: 'light',
        service: 'turn_on',
      })
    }
    expect(list).toHaveLength(5)
    expect(list[0]?.entityId).toBe('light.l5')
    expect(list[4]?.entityId).toBe('light.l1')
    const items = recentCommandsToEvalItems(list, (k) => k)
    expect(items[0]?.execute.channel).toBe('ha:command')
  })
})
