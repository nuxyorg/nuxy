// cspell:words testi
import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import { HUB_ENTRIES } from '../utils/hub-entries.ts'
import { HUB_TOOL_IDS } from '../utils/diagnose.ts'

describe('HUB_ENTRIES', () => {
  it('covers every hub tool once', () => {
    expect(HUB_ENTRIES.map((e) => e.toolId).sort()).toEqual([...HUB_TOOL_IDS].sort())
  })

  it('has a title and subtitle in every locale', () => {
    for (const [lang, file] of Object.entries({ en, tr, ja })) {
      const flat = flattenTranslations(file as Record<string, unknown>)
      for (const e of HUB_ENTRIES) {
        for (const part of ['title', 'subtitle']) {
          const key = `hubTools.${e.key}.${part}`
          expect(flat[key], `${lang} ${key}`).toEqual(expect.any(String))
        }
      }
    }
  })

  it('matches keywords and tool names, not unrelated text', () => {
    const find = (text: string) => HUB_ENTRIES.filter((e) => e.matches(text)).map((e) => e.key)
    expect(find('dns')).toEqual(['networkDoctor'])
    expect(find('hız testi')).toEqual(['speedTest'])
    expect(find('disk usage')).toEqual(['diskUsage'])
    expect(find('banana')).toEqual([])
  })
})
