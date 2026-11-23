import { describe, it, expect } from 'vitest'
import {
  cycleOption,
  formRows,
  parseAddQuery,
  partChoices,
  type AddDefaults,
} from '../utils/add-form.ts'

const defaults: AddDefaults = {
  engine: 'aria2',
  connections: 8,
  dir: '~/Downloads',
  aria2: true,
  folders: ['~/Downloads', '~/Desktop', '~/Videos'],
}

const URL_ = 'https://example.com/file.iso'

describe('parseAddQuery', () => {
  it('is null unless the free text is one http(s) url', () => {
    expect(parseAddQuery('', defaults)).toBeNull()
    expect(parseAddQuery('file', defaults)).toBeNull()
    expect(parseAddQuery('ftp://example.com/x', defaults)).toBeNull()
    expect(parseAddQuery(`${URL_} more`, defaults)).toBeNull()
  })

  it('takes the defaults for missing options', () => {
    expect(parseAddQuery(`  ${URL_} `, defaults)).toEqual({
      url: URL_,
      engine: 'aria2',
      connections: 8,
      dir: '~/Downloads',
      fileName: null,
    })
  })

  it('reads @via, @parts, @dir and @name', () => {
    expect(
      parseAddQuery(`${URL_} @via:curl @parts:16 @dir:"~/My Images" @name:linux.iso`, defaults)
    ).toEqual({
      url: URL_,
      engine: 'curl',
      connections: 16,
      dir: '~/My Images',
      fileName: 'linux.iso',
    })
  })

  it('falls back to curl when aria2c is missing', () => {
    const draft = parseAddQuery(`${URL_} @via:aria2`, { ...defaults, aria2: false })
    expect(draft?.engine).toBe('curl')
  })

  it('ignores an unknown engine and clamps parts', () => {
    const draft = parseAddQuery(`${URL_} @via:axel @parts:99`, defaults)
    expect(draft?.engine).toBe('aria2')
    expect(draft?.connections).toBe(16)
  })
})

describe('formRows', () => {
  it('asks for parts only for a multipart download', () => {
    const draft = parseAddQuery(URL_, defaults)!
    expect(formRows(draft)).toEqual(['via', 'parts', 'dir', 'name'])
    expect(formRows({ ...draft, engine: 'curl' })).toEqual(['via', 'dir', 'name'])
  })
})

describe('cycleOption', () => {
  it('switches the engine', () => {
    expect(cycleOption(URL_, 'via', 1, defaults)).toBe(`@via:curl ${URL_}`)
    expect(cycleOption(`@via:curl ${URL_}`, 'via', 1, defaults)).toBe(`@via:aria2 ${URL_}`)
  })

  it('keeps curl when aria2c is missing', () => {
    const d = { ...defaults, aria2: false, engine: 'curl' as const }
    expect(cycleOption(URL_, 'via', 1, d)).toBe(URL_)
  })

  it('steps through part counts, wrapping around', () => {
    expect(cycleOption(URL_, 'parts', 1, defaults)).toBe(`@parts:16 ${URL_}`)
    expect(cycleOption(`@parts:16 ${URL_}`, 'parts', 1, defaults)).toBe(`@parts:2 ${URL_}`)
    expect(cycleOption(URL_, 'parts', -1, defaults)).toBe(`@parts:4 ${URL_}`)
  })

  it('steps a non-listed part count to its nearest neighbor', () => {
    expect(cycleOption(`@parts:5 ${URL_}`, 'parts', 1, defaults)).toBe(`@parts:8 ${URL_}`)
    expect(cycleOption(`@parts:5 ${URL_}`, 'parts', -1, defaults)).toBe(`@parts:4 ${URL_}`)
  })

  it('steps through the folder choices', () => {
    expect(cycleOption(URL_, 'dir', 1, defaults)).toBe(`@dir:~/Desktop ${URL_}`)
    expect(cycleOption(URL_, 'dir', -1, defaults)).toBe(`@dir:~/Videos ${URL_}`)
    expect(cycleOption(`@dir:/mnt/x ${URL_}`, 'dir', 1, defaults)).toBe(`@dir:~/Downloads ${URL_}`)
  })

  it('quotes a folder with spaces', () => {
    const d = { ...defaults, folders: ['~/Downloads', '~/My Images'] }
    expect(cycleOption(URL_, 'dir', 1, d)).toBe(`@dir:"~/My Images" ${URL_}`)
  })

  it('leaves the file name to typing', () => {
    expect(cycleOption(URL_, 'name', 1, defaults)).toBe(URL_)
  })
})

describe('partChoices', () => {
  it('is the standard counts, plus a typed one in order', () => {
    expect(partChoices(8)).toEqual([2, 4, 8, 16])
    expect(partChoices(5)).toEqual([2, 4, 5, 8, 16])
  })
})
