import { describe, it, expect } from 'vitest'
import { parseProviderQuery } from '../utils/provider.ts'

describe('parseProviderQuery', () => {
  it('a word after a colon is a shortcode query; a closing colon marks it exact', () => {
    expect(parseProviderQuery(':smile')).toEqual({ query: ':smile', exact: false })
    expect(parseProviderQuery(':tada:')).toEqual({ query: ':tada:', exact: true })
    expect(parseProviderQuery(':+1:')).toEqual({ query: ':+1:', exact: true })
    expect(parseProviderQuery(':kalp')).toEqual({ query: ':kalp', exact: false })
  })

  it('an activation word followed by a query', () => {
    expect(parseProviderQuery('sym arrow')).toEqual({ query: 'arrow', exact: false })
    expect(parseProviderQuery('emoji @food pizza')).toEqual({ query: '@food pizza', exact: false })
    expect(parseProviderQuery('Sembol ok')).toEqual({ query: 'ok', exact: false })
    expect(parseProviderQuery('絵文字 ハート')).toEqual({ query: 'ハート', exact: false })
  })

  it('stays silent for everything else', () => {
    for (const text of [
      '',
      ':',
      ':a',
      ':)',
      '::',
      'smile',
      'sym',
      'symbolic',
      'http://x',
      ': tada',
      'a:b',
    ])
      expect([text, parseProviderQuery(text)]).toEqual([text, null])
  })
})
