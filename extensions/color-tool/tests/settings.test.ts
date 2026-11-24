import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/settings.ts'
import schema from '../settings.json'

describe('normalizeSettings', () => {
  it('uses the defaults for unset values', () => {
    expect(normalizeSettings({})).toEqual({
      hexCase: 'lower',
      defaultFormat: 'hex',
      tailwindVersion: '4',
      picker: 'auto',
    })
  })

  it('matches the defaults in settings.json', () => {
    const defaults = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
    expect(normalizeSettings(defaults)).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps valid values and replaces invalid ones', () => {
    expect(
      normalizeSettings({
        hexCase: 'upper',
        defaultFormat: 'oklch',
        tailwindVersion: 3,
        picker: 'grim',
      })
    ).toEqual({ hexCase: 'upper', defaultFormat: 'oklch', tailwindVersion: '3', picker: 'grim' })
    expect(
      normalizeSettings({
        hexCase: 'x',
        defaultFormat: 'lab',
        tailwindVersion: '5',
        picker: 'rm -rf',
      })
    ).toEqual(DEFAULT_SETTINGS)
  })

  it('every select option in settings.json is accepted', () => {
    for (const f of schema.fields) {
      for (const o of f.options) {
        expect(
          normalizeSettings({ [f.key]: o.value })[f.key as keyof typeof DEFAULT_SETTINGS]
        ).toBe(o.value)
      }
    }
  })
})
