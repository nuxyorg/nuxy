import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/settings.ts'
import schema from '../settings.json'

describe('normalizeSettings', () => {
  it('uses the defaults for unset values; auto-paste is off by default', () => {
    expect(normalizeSettings({})).toEqual({
      skinTone: 'none',
      emojiStyle: 'native',
      autoPaste: false,
      recentCount: 32,
      searchLanguages: 'ui',
    })
  })

  it('matches the defaults in settings.json', () => {
    const defaults = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
    expect(normalizeSettings(defaults)).toEqual(DEFAULT_SETTINGS)
  })

  it('every select option in settings.json is accepted', () => {
    for (const f of schema.fields) {
      for (const o of f.options ?? []) {
        const value = normalizeSettings({ [f.key]: o.value })[
          f.key as keyof typeof DEFAULT_SETTINGS
        ]
        expect(String(value)).toBe(o.value)
      }
    }
  })

  it('replaces invalid values', () => {
    expect(
      normalizeSettings({ skinTone: 'blue', autoPaste: 1, recentCount: 1000, searchLanguages: 'x' })
    ).toEqual(DEFAULT_SETTINGS)
    expect(normalizeSettings({ autoPaste: true }).autoPaste).toBe(true)
  })
})
