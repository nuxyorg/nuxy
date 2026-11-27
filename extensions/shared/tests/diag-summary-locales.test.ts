import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import ndEn from '../../network-doctor/locales/en.json'
import ndTr from '../../network-doctor/locales/tr.json'
import ndJa from '../../network-doctor/locales/ja.json'
import stEn from '../../speed-test/locales/en.json'
import stTr from '../../speed-test/locales/tr.json'
import stJa from '../../speed-test/locales/ja.json'
import duEn from '../../disk-usage/locales/en.json'
import duTr from '../../disk-usage/locales/tr.json'
import duJa from '../../disk-usage/locales/ja.json'

/**
 * The hub shows text the tools translate in their backends with `core.i18n.t`, which never
 * reads the reserved top-level `meta` key. Every key a summary uses must be a real one.
 */
const KEYS: Record<string, string[]> = {
  'network-doctor': ['hub.title'],
  'speed-test': ['hub.title', 'hub.headline'],
  'disk-usage': ['hub.title', 'hub.headline', 'hub.headlineReclaim'],
}

const locales: Record<string, Record<string, unknown>> = {
  '../../network-doctor/locales/en.json': ndEn,
  '../../network-doctor/locales/tr.json': ndTr,
  '../../network-doctor/locales/ja.json': ndJa,
  '../../speed-test/locales/en.json': stEn,
  '../../speed-test/locales/tr.json': stTr,
  '../../speed-test/locales/ja.json': stJa,
  '../../disk-usage/locales/en.json': duEn,
  '../../disk-usage/locales/tr.json': duTr,
  '../../disk-usage/locales/ja.json': duJa,
}

describe('diagSummary locale keys', () => {
  for (const [tool, keys] of Object.entries(KEYS)) {
    for (const lang of ['en', 'tr', 'ja']) {
      it(`${tool} ${lang} has every summary key`, () => {
        const file = locales[`../../${tool}/locales/${lang}.json`]
        expect(file).toBeDefined()
        const flat = flattenTranslations(file)
        for (const key of keys) expect(flat[key], key).toEqual(expect.any(String))
      })
    }
  }
})
