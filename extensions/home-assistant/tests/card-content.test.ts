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
  it('defaults plugs with metrics to both @ 2x1', () => {
    const plan = planCardContent(plug())
    expect(plan.size).toBe('2x1')
    expect(plan.mode).toBe('both')
    expect(plan.showSwitch).toBe(true)
    expect(plan.showPrimaryReading).toBe(true)
    expect(plan.primaryReading?.display).toBe('12 W')
    expect(plan.showSecondaryReadings).toBe(true)
  })

  it('drops secondary readings on 1x1', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '1x1', mode: 'both' })
    expect(plan.showPrimaryReading).toBe(true)
    expect(plan.showSecondaryReadings).toBe(false)
    expect(plan.showSparkline).toBe(false)
  })

  it('shows sparkline only when height is at least 2', () => {
    expect(
      planCardContent(plug(), { col: 1, row: 1, size: '1x2', mode: 'detail' }).showSparkline
    ).toBe(true)
    expect(
      planCardContent(plug(), { col: 1, row: 1, size: '2x1', mode: 'detail' }).showSparkline
    ).toBe(false)
  })

  it('switch mode hides readings', () => {
    const plan = planCardContent(plug(), { col: 1, row: 1, size: '1x1', mode: 'switch' })
    expect(plan.showSwitch).toBe(true)
    expect(plan.showPrimaryReading).toBe(false)
  })
})
