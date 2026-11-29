import { describe, it, expect } from 'vitest'
import {
  acModes,
  isSamsungWindFree,
  presetOptions,
  presetLabelKey,
  presetPresentation,
  tempAdjustable,
} from '../utils/samsung-ac.ts'
import type { HaEntity } from '../types.ts'

const PRESETS = [
  'none',
  'sleep',
  'quiet',
  'smart',
  'boost',
  'motion_indirect',
  'wind_free',
  'wind_free_sleep',
  'dry_comfort',
]

function ac(state: string, preset = 'none', presets = PRESETS): HaEntity {
  return {
    entityId: 'climate.bedroom_ac',
    domain: 'climate',
    name: 'AC',
    state,
    attributes: {
      hvac_modes: ['off', 'auto', 'cool', 'dry', 'heat', 'fan_only'],
      preset_modes: presets,
      preset_mode: preset,
    },
  }
}

const allowed = (e: HaEntity) =>
  presetOptions(e)
    .filter((o) => o.allowed)
    .map((o) => o.mode)

describe('isSamsungWindFree', () => {
  it('detects the SmartThings WindFree preset set', () => {
    expect(isSamsungWindFree(ac('heat'))).toBe(true)
    expect(isSamsungWindFree(ac('heat', 'none', ['none', 'eco', 'away']))).toBe(false)
  })
})

describe('acModes', () => {
  it('lists operating modes without off, in the Samsung order, purify for fan_only', () => {
    expect(acModes(ac('heat'))).toEqual([
      { mode: 'auto', label: 'auto' },
      { mode: 'cool', label: 'cool' },
      { mode: 'dry', label: 'dry' },
      { mode: 'fan_only', label: 'purify' },
      { mode: 'heat', label: 'heat' },
    ])
  })

  it('calls fan_only "fan" on other devices and skips modes HA does not offer', () => {
    const generic = ac('cool', 'none', ['none', 'eco'])
    generic.attributes.hvac_modes = ['off', 'cool', 'fan_only']
    expect(acModes(generic)).toEqual([
      { mode: 'cool', label: 'cool' },
      { mode: 'fan_only', label: 'fan' },
    ])
  })
})

describe('presetOptions', () => {
  it('purify (fan_only) only allows WindFree', () => {
    expect(allowed(ac('fan_only'))).toEqual(['none', 'wind_free'])
  })

  it('heat only allows Fast (boost), Quiet and Eco (smart)', () => {
    expect(allowed(ac('heat'))).toEqual(['none', 'quiet', 'smart', 'boost'])
    const heat = presetOptions(ac('heat'))
    expect(heat.find((o) => o.mode === 'wind_free')).toMatchObject({ allowed: false })
    expect(heat.find((o) => o.mode === 'dry_comfort')).toMatchObject({ allowed: false })
  })

  it('leaves other modes and other brands unrestricted', () => {
    expect(allowed(ac('cool'))).toEqual(PRESETS)
    expect(allowed(ac('heat', 'none', ['none', 'eco', 'boost']))).toEqual(['none', 'eco', 'boost'])
  })

  it('marks the active preset', () => {
    expect(presetOptions(ac('heat', 'quiet')).find((o) => o.active)?.mode).toBe('quiet')
  })
})

describe('presetPresentation', () => {
  it('is a single toggle when only one preset can be used', () => {
    expect(presetPresentation(ac('fan_only'))).toEqual({ kind: 'toggle', mode: 'wind_free' })
  })

  it('is a menu otherwise, and nothing without presets', () => {
    expect(presetPresentation(ac('heat'))).toEqual({ kind: 'menu' })
    expect(presetPresentation(ac('heat', 'none', []))).toEqual({ kind: 'none' })
  })
})

describe('tempAdjustable', () => {
  it('is off in Samsung Purify and without a target temperature', () => {
    const heat = ac('heat')
    heat.attributes.temperature = 22
    expect(tempAdjustable(heat)).toBe(true)
    expect(tempAdjustable({ ...heat, state: 'fan_only' })).toBe(false)
    expect(tempAdjustable(ac('heat'))).toBe(false)
  })
})

describe('presetLabelKey', () => {
  it('names Samsung "smart" Eco (what the Samsung app calls it)', () => {
    expect(presetLabelKey(ac('heat'), 'smart')).toBe('eco')
    expect(presetLabelKey(ac('heat'), 'boost')).toBe('boost')
    expect(presetLabelKey(ac('heat', 'none', ['none', 'smart', 'eco']), 'smart')).toBe('smart')
  })
})

describe('presetOptions with the device-reported list', () => {
  it('uses available_presets from SmartThings Extras over the built-in rules', () => {
    const heat = ac('heat')
    heat.extras = [
      {
        entityId: 'sensor.bedroom_ac_available_presets',
        domain: 'sensor',
        name: 'AC Available presets',
        state: 'none,boost,quiet,sleep,smart',
        attributes: { presets: ['none', 'boost', 'quiet', 'sleep', 'smart'] },
      },
    ]
    expect(allowed(heat)).toEqual(['none', 'sleep', 'quiet', 'smart', 'boost'])
  })
})
