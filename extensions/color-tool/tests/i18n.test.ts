import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import manifest from '../manifest.json'
import schema from '../settings.json'
import { FORMAT_IDS } from '../utils/format.ts'
import { SECTION_ORDER } from '../utils/rows.ts'
import { CVD_TYPES } from '../utils/cvd.ts'

const keys = (o: object) => Object.keys(flattenTranslations(o as never)).sort()
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const flatEn = flattenTranslations(en as never) as Record<string, string>

describe('color-tool locales', () => {
  it('declares en, tr and ja', () => {
    expect(manifest.locales.supported).toEqual(['en', 'tr', 'ja'])
  })

  it.each([
    ['tr', tr],
    ['ja', ja],
  ])('%s has the same keys and placeholders as en', (_name, locale) => {
    expect(keys(locale)).toEqual(keys(en))
    const flat = flattenTranslations(locale as never) as Record<string, string>
    for (const k of Object.keys(flatEn))
      expect([k, placeholders(flat[k])]).toEqual([k, placeholders(flatEn[k])])
  })

  it('labels every setting, format, section and vision type', () => {
    for (const f of schema.fields) expect(flatEn[`settings.${f.key}.label`]).toBe(f.label)
    for (const id of FORMAT_IDS) expect(flatEn[`format.${id}`]).toBeTruthy()
    for (const s of SECTION_ORDER) expect(flatEn[`section.${s}`]).toBeTruthy()
    for (const c of CVD_TYPES) expect(flatEn[`cvd.${c}`]).toBeTruthy()
  })
})
