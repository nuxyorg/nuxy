import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import manifest from '../manifest.json'
import schema from '../settings.json'
import { FILTER_IDS } from '../utils/categories.ts'

const keys = (o: object) => Object.keys(flattenTranslations(o as never)).sort()
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const flatEn = flattenTranslations(en as never) as Record<string, string>

describe('symbols locales', () => {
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

  it('labels every setting, filter, section and paste blocker', () => {
    for (const f of schema.fields) expect(flatEn[`settings.${f.key}.label`]).toBe(f.label)
    for (const id of FILTER_IDS) expect(flatEn[`category.${id}`]).toBeTruthy()
    for (const s of ['favourite', 'recent', 'popular', 'result', 'identify'])
      expect(flatEn[`section.${s}`]).toBeTruthy()
    for (const b of ['gnome-wayland', 'no-display', 'platform', 'missing-tool'])
      expect(flatEn[`paste.${b}`]).toBeTruthy()
  })
})
