import { describe, it, expect } from 'vitest'
import { planCardContent } from '../utils/card-content.ts'
import type { HaEntity } from '../types.ts'

function plug(): HaEntity {
  return {
    entityId: 'switch.plug',
    domain: 'switch',
    name: 'Plug',
    state: 'on',
    attributes: {},
    related: [
      {
        entityId: 'sensor.plug_power',
        key: 'power',
        name: 'Power',
        state: '12',
        unit: 'W',
        display: '12 W',
      },
      {
        entityId: 'sensor.plug_energy',
        key: 'energy',
        name: 'Today',
        state: '1.2',
        unit: 'kWh',
        display: '1.2 kWh',
      },
    ],
  }
}

describe('planCardContent', () => {
  it('defaults plugs to 2×1 split: left like 1×1, spark on the right', () => {
    const plan = planCardContent(plug())
    expect(plan.size).toBe('2x1')
    expect(plan.mode).toBe('both')
    expect(plan.layout).toBe('split')
    expect(plan.showSwitch).toBe(true)
    expect(plan.showPrimaryReading).toBe(true)
    expect(plan.primaryReading?.display).toBe('12 W')
    expect(plan.showSecondaryReadings).toBe(false)
    expect(plan.showSparkline).toBe(true)
  })

  it('allows two secondaries only on 2×2 where height has room', () => {
    const rich = plug()
    rich.related = [
      ...(rich.related ?? []),
      {
        entityId: 'sensor.plug_month',
        key: 'energy_month',
        name: 'Month',
        state: '10',
        unit: 'kWh',
        display: '10 kWh',
      },
    ]
    const plan = planCardContent(rich, { col: 1, row: 1, size: '2x2', mode: 'both' })
    expect(plan.layout).toBe('stack')
    expect(plan.secondaryReadings).toHaveLength(2)
    expect(plan.showSparkline).toBe(true)
  })

  it('drops secondary readings on 1x1', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '1x1', mode: 'both' })
    expect(plan.layout).toBe('stack')
    expect(plan.showPrimaryReading).toBe(true)
    expect(plan.showSecondaryReadings).toBe(false)
    expect(plan.showSparkline).toBe(false)
  })

  it('stacks spark under content on tall 1×2', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '1x2', mode: 'both' })
    expect(plan.layout).toBe('stack')
    expect(plan.showPrimaryReading).toBe(true)
    expect(plan.showSecondaryReadings).toBe(false)
    expect(plan.showSparkline).toBe(true)
  })

  it('2×1 detail still splits with a side spark', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '2x1', mode: 'detail' })
    expect(plan.layout).toBe('split')
    expect(plan.showSparkline).toBe(true)
    expect(plan.showSecondaryReadings).toBe(false)
  })

  it('switch mode hides readings and spark', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '2x1', mode: 'switch' })
    expect(plan.showSwitch).toBe(true)
    expect(plan.showPrimaryReading).toBe(false)
    expect(plan.showSparkline).toBe(false)
    expect(plan.layout).toBe('stack')
  })
})
