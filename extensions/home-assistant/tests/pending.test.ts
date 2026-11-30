import { describe, it, expect } from 'vitest'
import {
  CONFIRM_TIMEOUT_MS,
  confirmDelay,
  isSatisfied,
  planIntent,
  reconcile,
  upsertPending,
  type PendingChange,
} from '../utils/pending.ts'
import type { HaEntity } from '../types.ts'

function e(overrides: Partial<HaEntity> = {}): HaEntity {
  return {
    entityId: 'switch.ac_display',
    domain: 'switch',
    name: 'Display',
    state: 'off',
    attributes: {},
    ...overrides,
  }
}

const climate = e({
  entityId: 'climate.ac',
  domain: 'climate',
  name: 'AC',
  state: 'heat',
  attributes: { temperature: 22, target_temp_step: 0.5, fan_mode: 'auto', preset_mode: 'none' },
})

describe('planIntent', () => {
  it('turns a switch toggle into an explicit turn_on with a matching expectation', () => {
    const plan = planIntent(e({ state: 'off' }), { kind: 'action', action: 'toggle' }, 'linked:x')
    expect(plan.call).toEqual({
      domain: 'switch',
      service: 'turn_on',
      data: { entity_id: 'switch.ac_display' },
    })
    expect(plan.change).toMatchObject({
      key: 'switch.ac_display|state',
      entityId: 'switch.ac_display',
      controlId: 'linked:x',
      patch: { state: 'on' },
    })
    expect(isSatisfied(e({ state: 'on' }), plan.change!.expect)).toBe(true)
    expect(isSatisfied(e({ state: 'off' }), plan.change!.expect)).toBe(false)
  })

  it('locks/unlocks explicitly instead of toggling', () => {
    const plan = planIntent(
      e({ entityId: 'lock.door', domain: 'lock', state: 'locked' }),
      { kind: 'action', action: 'toggle' },
      'tile'
    )
    expect(plan.call.service).toBe('unlock')
    expect(plan.change?.patch).toEqual({ state: 'unlocked' })
  })

  it('accepts the moving cover state as confirmation', () => {
    const plan = planIntent(
      e({ entityId: 'cover.blind', domain: 'cover', state: 'closed' }),
      { kind: 'action', action: 'open' },
      'tile'
    )
    expect(plan.call.service).toBe('open_cover')
    expect(isSatisfied(e({ state: 'opening' }), plan.change!.expect)).toBe(true)
  })

  it('has no expectation for cover stop', () => {
    const plan = planIntent(
      e({ entityId: 'cover.blind', domain: 'cover', state: 'opening' }),
      { kind: 'action', action: 'stop' },
      'tile'
    )
    expect(plan.change).toBeNull()
  })

  it('steps climate temperature from the displayed target', () => {
    const plan = planIntent(climate, { kind: 'action', action: 'warmer' }, 'temp')
    expect(plan.call).toEqual({
      domain: 'climate',
      service: 'set_temperature',
      data: { entity_id: 'climate.ac', temperature: 22.5 },
    })
    expect(plan.change).toMatchObject({
      key: 'climate.ac|temperature',
      patch: { attributes: { temperature: 22.5 } },
    })
  })

  it('plans hvac, fan and preset changes', () => {
    const hvac = planIntent(climate, { kind: 'hvac', mode: 'cool' }, 'hvac:cool')
    expect(hvac.call.service).toBe('set_hvac_mode')
    expect(hvac.call.data).toEqual({ entity_id: 'climate.ac', hvac_mode: 'cool' })
    expect(hvac.change).toMatchObject({ key: 'climate.ac|state', patch: { state: 'cool' } })

    const fan = planIntent(climate, { kind: 'fan', mode: 'low' }, 'fan:low')
    expect(fan.call.data).toEqual({ entity_id: 'climate.ac', fan_mode: 'low' })
    expect(fan.change).toMatchObject({ key: 'climate.ac|fan_mode' })
    expect(isSatisfied({ ...climate, attributes: { fan_mode: 'low' } }, fan.change!.expect)).toBe(
      true
    )

    const preset = planIntent(climate, { kind: 'preset', mode: 'quiet' }, 'preset:quiet')
    expect(preset.call.service).toBe('set_preset_mode')
    expect(preset.change).toMatchObject({ key: 'climate.ac|preset_mode' })
  })

  it('powers a climate on without guessing its mode', () => {
    const off = { ...climate, state: 'off' }
    const plan = planIntent(off, { kind: 'action', action: 'turnOn' }, 'power')
    expect(plan.call.service).toBe('turn_on')
    expect(plan.change?.patch).toEqual({})
    expect(isSatisfied({ ...climate, state: 'cool' }, plan.change!.expect)).toBe(true)
    expect(isSatisfied(off, plan.change!.expect)).toBe(false)
  })
})

describe('upsertPending', () => {
  it('replaces an older change on the same field', () => {
    const a = planIntent(climate, { kind: 'action', action: 'warmer' }, 'temp').change!
    const b = { ...a, patch: { attributes: { temperature: 23 } } }
    const list = upsertPending(upsertPending([], a, 1), b, 2)
    expect(list).toHaveLength(1)
    expect(list[0]!.startedAt).toBe(2)
    expect(list[0]!.patch).toEqual(b.patch)
  })
})

describe('reconcile', () => {
  const grouped: HaEntity[] = [{ ...climate, linked: [e({ state: 'off' })] }]
  const change = planIntent(
    e({ state: 'off' }),
    { kind: 'action', action: 'toggle' },
    'linked:x'
  ).change!
  const pending: PendingChange[] = upsertPending([], change, 1000)

  it('keeps the optimistic overlay while HA still reports the old state', () => {
    const out = reconcile(grouped, [e({ state: 'off' })], pending, 2000)
    expect(out.entities[0]!.linked![0]!.state).toBe('on')
    expect(out.pending).toHaveLength(1)
    expect(out.expired).toEqual([])
  })

  it('drops the change once HA confirms', () => {
    const out = reconcile(grouped, [e({ state: 'on' })], pending, 2000)
    expect(out.entities[0]!.linked![0]!.state).toBe('on')
    expect(out.pending).toEqual([])
  })

  it('expires unconfirmed changes and shows the real state', () => {
    const out = reconcile(grouped, [e({ state: 'off' })], pending, 1000 + CONFIRM_TIMEOUT_MS + 1)
    expect(out.entities[0]!.linked![0]!.state).toBe('off')
    expect(out.pending).toEqual([])
    expect(out.expired.map((p) => p.entityId)).toEqual(['switch.ac_display'])
  })

  it('applies fresh states for entities without pending changes', () => {
    const out = reconcile(grouped, [{ ...climate, state: 'cool' }], [], 0)
    expect(out.entities[0]!.state).toBe('cool')
    expect(out.entities[0]!.linked).toHaveLength(1)
  })

  it('clears pending when a matching state event arrives for that entity', () => {
    const out = reconcile(grouped, [e({ state: 'on' })], pending, 2000)
    expect(out.pending).toEqual([])
    expect(out.entities[0]!.linked![0]!.state).toBe('on')
  })

  it('keeps pending when an unrelated entity state event arrives', () => {
    const out = reconcile(grouped, [{ ...climate, state: 'cool' }], pending, 2000)
    expect(out.pending).toHaveLength(1)
    expect(out.entities[0]!.linked![0]!.state).toBe('on')
    expect(out.entities[0]!.state).toBe('cool')
  })
})

describe('confirmDelay', () => {
  it('starts fast and backs off', () => {
    expect(confirmDelay(0)).toBeLessThan(confirmDelay(3))
    expect(confirmDelay(50)).toBe(confirmDelay(20))
  })
})

describe('planIntent for SmartThings Extras entities', () => {
  it('select option → select.select_option, confirmed by the new state', () => {
    const sel = e({ entityId: 'select.ac_vertical_airflow', domain: 'select', state: 'swing' })
    const plan = planIntent(sel, { kind: 'select', option: 'fixed' }, 'air-v')
    expect(plan.call).toEqual({
      domain: 'select',
      service: 'select_option',
      data: { entity_id: 'select.ac_vertical_airflow', option: 'fixed' },
    })
    expect(plan.change?.patch).toEqual({ state: 'fixed' })
    expect(isSatisfied({ ...sel, state: 'fixed' }, plan.change!.expect)).toBe(true)
  })

  it('number value → number.set_value, confirmed numerically', () => {
    const num = e({ entityId: 'number.ac_room_size', domain: 'number', state: '16.5' })
    const plan = planIntent(num, { kind: 'number', value: 17 }, 'more:room_size')
    expect(plan.call.data).toEqual({ entity_id: 'number.ac_room_size', value: 17 })
    expect(isSatisfied({ ...num, state: '17.0' }, plan.change!.expect)).toBe(true)
  })

  it('button press has nothing to confirm', () => {
    const btn = e({ entityId: 'button.ac_filter_reset', domain: 'button', state: 'unknown' })
    const plan = planIntent(btn, { kind: 'press' }, 'more:filter_reset')
    expect(plan.call).toEqual({
      domain: 'button',
      service: 'press',
      data: { entity_id: 'button.ac_filter_reset' },
    })
    expect(plan.change).toBeNull()
  })

  it('reconcile and findEntity reach extras', () => {
    const sel = e({ entityId: 'select.ac_vertical_airflow', domain: 'select', state: 'swing' })
    const grouped: HaEntity[] = [{ ...climate, extras: [sel] }]
    const change = planIntent(sel, { kind: 'select', option: 'fixed' }, 'air-v').change!
    const out = reconcile(grouped, [sel], upsertPending([], change, 0), 100)
    expect(out.entities[0]!.extras![0]!.state).toBe('fixed')
  })
})
