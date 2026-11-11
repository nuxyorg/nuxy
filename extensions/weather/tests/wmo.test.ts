import { describe, it, expect } from 'vitest'
import { WMO_KEYS, wmoInfo } from '../utils/wmo.ts'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'

describe('wmoInfo', () => {
  it.each([
    [0, 'clear', 'sun'],
    [1, 'mainlyClear', 'sun'],
    [2, 'partlyCloudy', 'cloud-sun'],
    [3, 'overcast', 'cloud'],
    [45, 'fog', 'fog'],
    [48, 'rimeFog', 'fog'],
    [51, 'drizzleLight', 'cloud-rain'],
    [57, 'freezingDrizzleDense', 'cloud-rain'],
    [61, 'rainSlight', 'cloud-rain'],
    [65, 'rainHeavy', 'cloud-rain'],
    [67, 'freezingRainHeavy', 'cloud-rain'],
    [71, 'snowSlight', 'cloud-snow'],
    [77, 'snowGrains', 'cloud-snow'],
    [80, 'showersSlight', 'cloud-rain'],
    [82, 'showersViolent', 'cloud-rain'],
    [85, 'snowShowersSlight', 'cloud-snow'],
    [95, 'thunderstorm', 'cloud-lightning'],
    [96, 'thunderstormHailSlight', 'cloud-lightning'],
    [99, 'thunderstormHailHeavy', 'cloud-lightning'],
  ])('maps code %i to %s / %s by day', (code, key, icon) => {
    expect(wmoInfo(code, true)).toEqual({ key, icon })
  })

  it('uses night icons for clear and partly cloudy skies', () => {
    expect(wmoInfo(0, false).icon).toBe('moon')
    expect(wmoInfo(1, false).icon).toBe('moon')
    expect(wmoInfo(2, false).icon).toBe('cloud-moon')
    expect(wmoInfo(3, false).icon).toBe('cloud')
    expect(wmoInfo(61, false).icon).toBe('cloud-rain')
  })

  it('falls back to "unknown" for codes outside the WMO table', () => {
    expect(wmoInfo(42, true)).toEqual({ key: 'unknown', icon: 'cloud' })
    expect(wmoInfo(Number.NaN, true).key).toBe('unknown')
  })

  it('has a localized description for every key in en, tr and ja', () => {
    for (const locale of [en, tr, ja] as Array<{ wmo: Record<string, string> }>) {
      for (const key of [...WMO_KEYS, 'unknown']) {
        expect(locale.wmo[key], key).toEqual(expect.any(String))
      }
    }
  })
})
