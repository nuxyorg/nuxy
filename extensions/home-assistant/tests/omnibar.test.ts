import { describe, it, expect } from 'vitest'
import { buildEvalItem, matchEntities } from '../utils/omnibar.ts'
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
