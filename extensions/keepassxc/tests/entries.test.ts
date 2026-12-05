// cspell:words şirket İrket
import { describe, it, expect } from 'vitest'
import { filterEntries, parseEntryList, quoteArg } from '../utils/entries.ts'

const LS = [
  'GitHub',
  'Quote "Test" \\back',
  'Work/',
  'Work/Mail Şirket',
  'Work/Deep/',
  'Work/Deep/VPN',
  '',
].join('\n')

describe('quoteArg', () => {
  it('wraps in double quotes and escapes backslash and quote', () => {
    expect(quoteArg('Work/Mail Şirket')).toBe('"Work/Mail Şirket"')
    expect(quoteArg('Quote "Test" \\back')).toBe('"Quote \\"Test\\" \\\\back"')
  })

  it('refuses a line break: it would end the command and start another', () => {
    expect(() => quoteArg('a\nshow -s -a Password b')).toThrow()
    expect(() => quoteArg('a\rb')).toThrow()
  })
})

describe('parseEntryList', () => {
  it('keeps entries, drops group lines, splits title and group', () => {
    expect(parseEntryList(LS)).toEqual([
      { path: 'GitHub', title: 'GitHub', group: '' },
      { path: 'Quote "Test" \\back', title: 'Quote "Test" \\back', group: '' },
      { path: 'Work/Mail Şirket', title: 'Mail Şirket', group: 'Work' },
      { path: 'Work/Deep/VPN', title: 'VPN', group: 'Work/Deep' },
    ])
  })

  it('reads an empty database as no entries', () => {
    expect(parseEntryList('')).toEqual([])
  })
})

describe('filterEntries', () => {
  const entries = parseEntryList(LS)

  it('returns everything, sorted by title, for an empty query', () => {
    expect(filterEntries(entries, '  ').map((e) => e.title)).toEqual([
      'GitHub',
      'Mail Şirket',
      'Quote "Test" \\back',
      'VPN',
    ])
  })

  it('matches title and group, case-insensitively (Turkish i too)', () => {
    expect(filterEntries(entries, 'şİrket').map((e) => e.path)).toEqual(['Work/Mail Şirket'])
    expect(filterEntries(entries, 'work').map((e) => e.path)).toEqual([
      'Work/Mail Şirket',
      'Work/Deep/VPN',
    ])
  })

  it('ranks a title prefix above a match elsewhere', () => {
    const list = parseEntryList('Mail\nGmail\nWork/\nWork/Mailbox\n')
    expect(filterEntries(list, 'mail').map((e) => e.path)).toEqual([
      'Mail',
      'Work/Mailbox',
      'Gmail',
    ])
  })

  it('needs every word to match', () => {
    expect(filterEntries(entries, 'work vpn').map((e) => e.path)).toEqual(['Work/Deep/VPN'])
    expect(filterEntries(entries, 'work github')).toEqual([])
  })
})
