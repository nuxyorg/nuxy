import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import { BLOCK_REASONS } from '../../shared/process.ts'

describe('system-monitor locales', () => {
  const keys = (o: object) => Object.keys(flattenTranslations(o as any)).sort()

  it('tr and ja have every English key', () => {
    expect(keys(tr)).toEqual(keys(en))
    expect(keys(ja)).toEqual(keys(en))
  })

  it('every block reason has a message', () => {
    for (const r of BLOCK_REASONS) expect(en.blocked).toHaveProperty(r)
  })

  it('keeps the placeholders of each English string', () => {
    const flatEn = flattenTranslations(en as any) as Record<string, string>
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const other of [tr, ja]) {
      const flat = flattenTranslations(other as any) as Record<string, string>
      for (const [k, v] of Object.entries(flatEn)) expect(vars(flat[k]), k).toEqual(vars(v))
    }
  })
})
