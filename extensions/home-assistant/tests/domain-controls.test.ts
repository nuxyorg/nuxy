import { describe, it, expect } from 'vitest'
import {
  COLOR_PRESETS,
  brightnessPct,
  clampPct,
  coverPosition,
  coverSupportsTilt,
  coverTilt,
  lightCapabilities,
  lightGroupMembers,
  nextBrightness,
  nextColorTempKelvin,
  nextCoverPosition,
  nextCoverTilt,
  planCoverPosition,
  planCoverTilt,
  planLightBrightness,
  planLightColor,
  planLightColorTemp,
  planSceneOrScript,
  scriptFields,
} from '../utils/domain-controls.ts'
import type { HaEntity } from '../types.ts'

function light(attrs: Record<string, unknown> = {}, state = 'on'): HaEntity {
  return {
    entityId: 'light.lamp',
    domain: 'light',
    name: 'Lamp',
    state,
    attributes: attrs,
  }
}

function cover(attrs: Record<string, unknown> = {}, state = 'open'): HaEntity {
  return {
    entityId: 'cover.blind',
    domain: 'cover',
    name: 'Blind',
    state,
    attributes: attrs,
  }
}

describe('lightCapabilities', () => {
  it('detects onoff / brightness / color_temp / color from supported_color_modes', () => {
    expect(lightCapabilities(light({ supported_color_modes: ['onoff'] }))).toEqual({
      onoff: true,
      brightness: false,
      colorTemp: false,
      color: false,
    })
    expect(
      lightCapabilities(light({ supported_color_modes: ['brightness', 'color_temp'] }))
    ).toEqual({
      onoff: true,
      brightness: true,
      colorTemp: true,
      color: false,
    })
    expect(lightCapabilities(light({ supported_color_modes: ['hs', 'xy'] })).color).toBe(true)
    expect(lightCapabilities(light({ supported_color_modes: ['rgb'] })).color).toBe(true)
  })

  it('falls back to brightness when brightness attribute exists', () => {
    expect(lightCapabilities(light({ brightness: 128 })).brightness).toBe(true)
  })
})

describe('brightness / color temp payloads', () => {
  it('reads brightness as percent and steps by 5 / 1', () => {
    expect(brightnessPct(light({ brightness: 128 }))).toBe(50)
    expect(nextBrightness(50, 5)).toBe(55)
    expect(nextBrightness(50, -1)).toBe(49)
    expect(nextBrightness(98, 5)).toBe(100)
    expect(clampPct(-3)).toBe(0)
  })

  it('builds light.turn_on with brightness_pct', () => {
    expect(planLightBrightness(light(), 40)).toEqual({
      domain: 'light',
      service: 'turn_on',
      data: { entity_id: 'light.lamp', brightness_pct: 40 },
    })
  })

  it('builds color_temp_kelvin within the entity range', () => {
    const e = light({
      min_color_temp_kelvin: 2000,
      max_color_temp_kelvin: 6500,
      color_temp_kelvin: 3000,
    })
    expect(nextColorTempKelvin(e, 1)).toBe(3100)
    expect(planLightColorTemp(e, 3100)).toEqual({
      domain: 'light',
      service: 'turn_on',
      data: { entity_id: 'light.lamp', color_temp_kelvin: 3100 },
    })
  })

  it('applies hs presets from the swatch row', () => {
    expect(COLOR_PRESETS.length).toBeGreaterThanOrEqual(8)
    const white = COLOR_PRESETS.find((p) => p.id === 'white')!
    expect(planLightColor(light(), white)).toEqual({
      domain: 'light',
      service: 'turn_on',
      data: { entity_id: 'light.lamp', hs_color: white.hs },
    })
  })
})

describe('covers', () => {
  it('reads position/tilt and builds set_cover_position / set_cover_tilt_position', () => {
    const e = cover({ current_position: 40, current_tilt_position: 20, supported_features: 255 })
    expect(coverPosition(e)).toBe(40)
    expect(coverSupportsTilt(e)).toBe(true)
    expect(nextCoverPosition(40, 10)).toBe(50)
    expect(nextCoverTilt(20, -1)).toBe(19)
    expect(planCoverPosition(e, 50)).toEqual({
      domain: 'cover',
      service: 'set_cover_position',
      data: { entity_id: 'cover.blind', position: 50 },
    })
    expect(planCoverTilt(e, 19)).toEqual({
      domain: 'cover',
      service: 'set_cover_tilt_position',
      data: { entity_id: 'cover.blind', tilt_position: 19 },
    })
  })
})

describe('scenes & scripts', () => {
  it('runs scene.turn_on and stops a running script with turn_off', () => {
    const scene: HaEntity = {
      entityId: 'scene.movie',
      domain: 'scene',
      name: 'Movie',
      state: 'unknown',
      attributes: {},
    }
    expect(planSceneOrScript(scene)).toEqual({
      domain: 'scene',
      service: 'turn_on',
      data: { entity_id: 'scene.movie' },
    })
    const running: HaEntity = {
      entityId: 'script.cleanup',
      domain: 'script',
      name: 'Cleanup',
      state: 'on',
      attributes: {},
    }
    expect(planSceneOrScript(running)).toEqual({
      domain: 'script',
      service: 'turn_off',
      data: { entity_id: 'script.cleanup' },
    })
  })

  it('lists script fields for the form section', () => {
    const script: HaEntity = {
      entityId: 'script.delay',
      domain: 'script',
      name: 'Delay',
      state: 'off',
      attributes: {
        fields: {
          minutes: { selector: { number: { min: 1, max: 60 } }, name: 'Minutes' },
          mode: { selector: { select: { options: ['a', 'b'] } }, name: 'Mode' },
        },
      },
    }
    expect(scriptFields(script)).toEqual([
      { key: 'minutes', name: 'Minutes', kind: 'number', min: 1, max: 60 },
      { key: 'mode', name: 'Mode', kind: 'select', options: ['a', 'b'] },
    ])
  })
})

describe('light groups', () => {
  it('returns member entity ids from the entity_id attribute', () => {
    expect(lightGroupMembers(light({ entity_id: ['light.a', 'light.b'] }))).toEqual([
      'light.a',
      'light.b',
    ])
    expect(lightGroupMembers(light({}))).toEqual([])
  })
})
