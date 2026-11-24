// cspell:words isaret işaret işareti kalp tire uzun saplanmış
import { describe, it, expect } from 'vitest'
import { createIndex, search, browse, type SearchOptions } from '../utils/search.ts'
import { loadDb } from '../utils/load.ts'
import { makeDb } from './helpers.ts'

const ALL: SearchOptions = { langs: ['en', 'tr', 'ja'] }

const fixture = createIndex(
  makeDb(
    [
      { char: 'A', en: ['sub star'] },
      { char: 'B', en: ['starfish'] },
      { char: 'C', en: ['blue thing', 'stardust'] },
      { char: 'D', en: ['star'] },
      { char: 'E', en: ['shooting star'] },
      { char: 'F', en: ['other', 'star'] },
      { char: 'G', en: ['red heart', 'heart', 'love'], tr: ['kırmızı kalp', 'kalp'], emoji: true },
      { char: 'H', en: ['heart suit', 'heart'], ja: ['ハート'], emoji: true },
      { char: 'I', en: ['party popper', 'tada'], codes: 'tada', emoji: true, cats: ['activities'] },
      { char: 'J', uname: 'LEFTWARDS DOUBLE ARROW', cats: ['arrows'] },
      { char: 'K', uname: 'RIGHTWARDS ARROW', cats: ['arrows'] },
      { char: 'L', en: ['umbrella with rain drops'] },
    ],
    ['G']
  )
)

const chars = (q: string, opts: SearchOptions = ALL) =>
  search(fixture, q, opts).map((m) => m.entry.char)

describe('search ranking (fixture)', () => {
  it('exact name or keyword, then name prefix, then word or keyword prefix', () => {
    const res = search(fixture, 'star', ALL)
    expect(res.map((m) => [m.entry.char, m.tier])).toEqual([
      ['D', 0],
      ['F', 0],
      ['B', 1],
      ['A', 2],
      ['C', 2],
      ['E', 2],
    ])
  })

  it('substrings of two or more characters come last', () => {
    expect(search(fixture, 'brell', ALL).map((m) => [m.entry.char, m.tier])).toEqual([['L', 3]])
    expect(chars('m')).toEqual([])
  })

  it('within a tier: favourites, then recents, then popular characters, then data order', () => {
    expect(chars('heart')).toEqual(['G', 'H'])
    expect(chars('heart', { ...ALL, recents: ['H'] })).toEqual(['H', 'G'])
    expect(chars('star', { ...ALL, recents: ['F'], favourites: ['E'] }).slice(0, 4)).toEqual([
      'F',
      'D',
      'B',
      'E',
    ])
  })

  it('only searches the requested languages', () => {
    expect(chars('kalp', { langs: ['en'] })).toEqual([])
    expect(chars('kalp', { langs: ['tr', 'en'] })).toEqual(['G'])
    expect(chars('ハート', { langs: ['ja'] })).toEqual(['H'])
  })

  it('Unicode names are searched as English names', () => {
    expect(chars('double arrow')).toEqual(['J'])
    expect(chars('arrow')).toEqual(['J', 'K'])
  })

  it('every word of a multi-word query must match', () => {
    expect(chars('rain umbrella')).toEqual(['L'])
    expect(chars('rain heart')).toEqual([])
  })

  it('shortcodes match exactly or by prefix', () => {
    expect(search(fixture, 'tada', { ...ALL, shortcode: true })[0]).toMatchObject({
      entry: { char: 'I' },
      tier: 0,
    })
    expect(chars('tad', { ...ALL, shortcode: true })).toEqual(['I'])
  })

  it('filters by category or emoji', () => {
    expect(chars('heart', { ...ALL, filter: 'arrows' })).toEqual([])
    expect(chars('arrow', { ...ALL, filter: 'arrows' })).toEqual(['J', 'K'])
    expect(chars('a', { ...ALL, filter: 'emoji' }).every((c) => 'GHI'.includes(c))).toBe(true)
  })

  it('tolerates one typo in words of five or more letters only', () => {
    expect(chars('umbrela')).toEqual(['L'])
    expect(search(fixture, 'umbrela', ALL)[0].tier).toBe(4)
    expect(chars('hart')).toEqual([])
  })

  it('browse lists a category in data order', () => {
    expect(browse(fixture, 'arrows').map((e) => e.char)).toEqual(['J', 'K'])
    expect(browse(fixture, 'emoji').map((e) => e.char)).toEqual(['G', 'H', 'I'])
  })
})

describe('search (real data)', () => {
  const index = createIndex(loadDb())
  const top = (q: string, n: number, opts: SearchOptions = ALL) =>
    search(index, q, opts)
      .slice(0, n)
      .map((m) => m.entry.char)

  it('README phase 1: kalp, heart and ハート all find ❤️ first', () => {
    expect(top('heart', 1, { langs: ['en'] })).toEqual(['❤️'])
    expect(top('kalp', 1, { langs: ['tr', 'en'] })).toEqual(['❤️'])
    expect(top('ハート', 1, { langs: ['ja', 'en'] })).toEqual(['❤️'])
    expect(top('heart', 1)).toEqual(['❤️'])
  })

  it('Turkish folding: isaret finds what işaret finds', () => {
    const tr: SearchOptions = { langs: ['tr', 'en'] }
    expect(top('isaret', 20, tr)).toEqual(top('işaret', 20, tr))
    expect(top('ok işareti', 1, tr)).toEqual(['✓'])
    expect(top('ok isareti', 1, tr)).toEqual(['✓'])
  })

  it('example 1: ok finds the check marks, thumbs up, OK hand and OK button', () => {
    const res = top('ok', 12, { langs: ['en'] })
    for (const c of ['✓', '👍', '👌', '🆗']) expect(res).toContain(c)
  })

  it('example 2: @arrows double lists double arrows only', () => {
    const res = search(index, 'double', { ...ALL, filter: 'arrows' }).map((m) => m.entry)
    expect(res.slice(0, 12).map((e) => e.char)).toEqual(
      expect.arrayContaining(['⇒', '⇐', '⇔', '⇑', '⇓'])
    )
    expect(res.every((e) => e.cats.includes('arrows'))).toBe(true)
  })

  it('example 3: tire (Turkish for dash) finds the dashes and the hyphen', () => {
    expect(top('tire', 3, { langs: ['tr'] }).sort()).toEqual(['‐', '–', '—'].sort())
  })

  it('example 5 and shortcodes: tada, +1, thumbsup', () => {
    expect(top('tada', 1, { ...ALL, shortcode: true })).toEqual(['🎉'])
    expect(top('+1', 1, { ...ALL, shortcode: true })).toEqual(['👍'])
    expect(top('thumbsup', 1, { ...ALL, shortcode: true })).toEqual(['👍'])
  })

  it('Japanese keywords: 矢印 finds arrows', () => {
    const res = top('矢印', 10, { langs: ['ja'] })
    expect(res).toContain('→')
  })

  it('aliases: tick and degree', () => {
    expect(top('tick', 3, { langs: ['en'] })).toContain('✓')
    expect(top('degree', 1, { langs: ['en'] })).toEqual(['°'])
  })

  it('a query stays fast', () => {
    const start = performance.now()
    for (const q of ['a', 'heart', 'arrow', 'isaret', 'umbrela']) search(index, q, ALL)
    expect((performance.now() - start) / 5).toBeLessThan(50)
  })
})
