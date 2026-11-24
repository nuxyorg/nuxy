import { describe, it, expect } from 'vitest'
import { userLocale } from '../currency.ts'

describe('userLocale', () => {
  it('borrows the system region when the language matches', () => {
    expect(userLocale('en', 'en-CA')).toBe('en-CA')
    expect(userLocale('tr', 'tr-TR')).toBe('tr-TR')
  })

  it('keeps the extension locale when the languages differ or it has a region', () => {
    expect(userLocale('tr', 'en-US')).toBe('tr')
    expect(userLocale('ja-JP', 'en-US')).toBe('ja-JP')
  })

  it('treats an invalid locale as en', () => {
    expect(userLocale('not a locale', 'en-US')).toBe('en-US')
    expect(userLocale('not a locale', 'tr-TR')).toBe('en')
  })
})
