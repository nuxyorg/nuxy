/* cspell:ignore Fnyaa */
import { describe, it, expect } from 'vitest'
import { parseNyaaHtml } from '../utils/parse.ts'

const row = (magnetHref: string) => `<table><tbody>
<tr class="success">
  <td><a href="/?c=1_2" title="Anime - English-translated"></a></td>
  <td colspan="2"><a href="/view/1234567" title="Re Zero &amp; Friends">Re Zero &amp; Friends</a></td>
  <td class="text-center"><a href="/download/1234567.torrent"></a><a href="${magnetHref}"></a></td>
  <td class="text-center">2.3 GiB</td>
  <td class="text-center" data-timestamp="1700000000">2023-11-14</td>
  <td class="text-center">490</td>
  <td class="text-center">2</td>
</tr>
</tbody></table>`

describe('parseNyaaHtml', () => {
  it('decodes HTML entities in the magnet so dn= and tr= reach the torrent client', () => {
    const [result] = parseNyaaHtml(
      row(
        'magnet:?xt=urn:btih:8cf2252d8cd7582724ab780b878dc971156253ee&amp;dn=Re%20Zero&amp;tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce'
      )
    )
    expect(result?.magnet).toBe(
      'magnet:?xt=urn:btih:8cf2252d8cd7582724ab780b878dc971156253ee&dn=Re%20Zero&tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce'
    )
    expect(new URLSearchParams(result!.magnet.slice('magnet:?'.length)).get('dn')).toBe('Re Zero')
  })

  it('decodes the title and reads size, seeds and leeches', () => {
    const [result] = parseNyaaHtml(row('magnet:?xt=urn:btih:abc'))
    expect(result).toMatchObject({
      id: '1234567',
      title: 'Re Zero & Friends',
      size: '2.3 GiB',
      seeds: 490,
      leeches: 2,
    })
  })
})
