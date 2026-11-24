import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/settings.ts'
import schema from '../settings.json'

describe('normalizeSettings', () => {
  it('uses the defaults for unset values', () => {
    expect(normalizeSettings({})).toEqual({
      defaultFlags: 'gm',
      timeoutMs: 200,
      defaultFlavour: 'js',
      codeLanguage: 'js',
    })
  })

  it('matches the defaults in settings.json', () => {
    const defaults = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
    expect(normalizeSettings(defaults)).toEqual(DEFAULT_SETTINGS)
  })

  it('reads valid values and drops invalid ones', () => {
    expect(
      normalizeSettings({
        defaultFlags: ' gi ',
        timeoutMs: '1000',
        defaultFlavour: 'py',
        codeLanguage: 'rust',
      })
    ).toEqual({ defaultFlags: 'gi', timeoutMs: 1000, defaultFlavour: 'py', codeLanguage: 'rust' })
    expect(
      normalizeSettings({
        defaultFlags: 'gq',
        timeoutMs: '7',
        defaultFlavour: 'perl',
        codeLanguage: 'cobol',
      })
    ).toEqual(DEFAULT_SETTINGS)
  })
})
