// cspell:words Kolkata
import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/settings.ts'
import schema from '../settings.json'

describe('normalizeSettings', () => {
  it('uses the defaults for unset values', () => {
    expect(normalizeSettings({})).toEqual({
      jsonIndent: '2',
      extraTimezones: ['UTC'],
      passwordLength: 24,
      passwordSymbols: true,
      inlineAnswers: true,
    })
  })

  it('matches the defaults in settings.json', () => {
    const defaults = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
    expect(normalizeSettings(defaults)).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps only valid IANA zones, without duplicates, at most 6', () => {
    expect(
      normalizeSettings({ extraTimezones: 'Asia/Tokyo, Not/AZone, utc, Asia/Tokyo,,' })
        .extraTimezones
    ).toEqual(['Asia/Tokyo', 'UTC'])
    expect(normalizeSettings({ extraTimezones: '' }).extraTimezones).toEqual([])
    const many =
      'UTC,Asia/Tokyo,Europe/Berlin,America/New_York,Asia/Kolkata,Europe/London,Australia/Sydney'
    expect(normalizeSettings({ extraTimezones: many }).extraTimezones).toHaveLength(6)
  })

  it('reads the selects and toggles', () => {
    expect(
      normalizeSettings({
        jsonIndent: 'tab',
        passwordLength: '64',
        passwordSymbols: false,
        inlineAnswers: false,
      })
    ).toMatchObject({
      jsonIndent: 'tab',
      passwordLength: 64,
      passwordSymbols: false,
      inlineAnswers: false,
    })
    expect(normalizeSettings({ jsonIndent: '3', passwordLength: '5' })).toMatchObject({
      jsonIndent: '2',
      passwordLength: 24,
    })
  })
})
