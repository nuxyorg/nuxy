import { describe, it, expect } from 'vitest'
import { flattenTranslations } from '@nuxyorg/core'
import { httpKind, HTTP_STATUS } from '../utils/kinds/http-status.ts'
import en from '../locales/en.json'
import { find, ids, value } from './helpers.ts'

describe('http status kind', () => {
  it('scores "HTTP nnn" 0.95, known bare codes 0.75, unknown 0', () => {
    expect(httpKind.detect('HTTP 418')).toBe(0.95)
    expect(httpKind.detect('http/1.1 404')).toBe(0.95)
    expect(httpKind.detect('404')).toBe(0.75)
    expect(httpKind.detect('299')).toBe(0)
    expect(httpKind.detect('HTTP 299')).toBe(0)
    expect(httpKind.detect('4040')).toBe(0)
  })

  it('shows name, meaning, typical cause and class', async () => {
    expect(ids(httpKind, '404')).toEqual(['name', 'meaning', 'cause', 'class'])
    expect(find(httpKind, 'HTTP 418', 'name').inline).toBe(true)
    expect(await value(httpKind, 'HTTP 418', 'name')).toBe("418 I'm a teapot")
    expect(await value(httpKind, '404', 'meaning')).toBe('Nothing exists at this URL.')
    expect(await value(httpKind, '502', 'class')).toBe('5xx server error')
  })

  it('every code in the table has a meaning and a cause in en', () => {
    const flat = flattenTranslations(en) as Record<string, string>
    for (const code of Object.keys(HTTP_STATUS)) {
      expect(flat[`http.codes.${code}.meaning`], code).toBeTruthy()
      expect(flat[`http.codes.${code}.cause`], code).toBeTruthy()
    }
  })
})
