import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import manifest from '../manifest.json'
import schema from '../settings.json'
import { KINDS } from '../utils/detect.ts'

const keys = (o: object) => Object.keys(flattenTranslations(o as never)).sort()
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('dev-toolkit locales', () => {
  it('declares en, tr and ja', () => {
    expect(manifest.locales.supported).toEqual(['en', 'tr', 'ja'])
  })

  it.each([
    ['tr', tr],
    ['ja', ja],
  ])('%s has the same keys and placeholders as en', (_name, locale) => {
    expect(keys(locale)).toEqual(keys(en))
    const flatEn = flattenTranslations(en as never) as Record<string, string>
    const flat = flattenTranslations(locale as never) as Record<string, string>
    for (const k of Object.keys(flatEn))
      expect([k, placeholders(flat[k])]).toEqual([k, placeholders(flatEn[k])])
  })

  it('labels every setting and every kind', () => {
    const flat = flattenTranslations(en as never) as Record<string, string>
    for (const f of schema.fields) expect(flat[`settings.${f.key}.label`]).toBe(f.label)
    for (const k of KINDS) expect(flat[`kind.${k.kind}`]).toBeTruthy()
  })
})
