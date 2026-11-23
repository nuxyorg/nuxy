import { describe, it, expect } from 'vitest'
import { linkNotes } from '../utils/link-notes.ts'
import type { LinkInfo } from '../utils/link-probe.ts'

const info: LinkInfo = {
  url: 'https://h.example/a.iso',
  finalUrl: 'https://h.example/a.iso',
  status: 206,
  size: 1000,
  contentType: 'application/octet-stream',
  fileName: 'a.iso',
  fileNameFromServer: false,
  lastModified: null,
  resumable: true,
  server: null,
  hosts: ['h.example'],
  kind: 'archive',
}

describe('linkNotes', () => {
  it('has nothing to say about a healthy link with room for it', () => {
    expect(linkNotes({ status: 'ready', info, error: null }, 5000)).toEqual([])
  })

  it('says nothing while the probe runs', () => {
    expect(linkNotes({ status: 'loading', info: null, error: null }, 0)).toEqual([])
  })

  it('reports an unreachable server', () => {
    expect(
      linkNotes({ status: 'failed', info: null, error: 'Could not resolve host' }, null)
    ).toEqual([
      { level: 'error', key: 'notes.unreachable', params: { reason: 'Could not resolve host' } },
    ])
  })

  it('reports an error status', () => {
    expect(
      linkNotes({ status: 'ready', info: { ...info, status: 404 }, error: null }, null)
    ).toEqual([{ level: 'error', key: 'notes.httpError', params: { status: 404 } }])
  })

  it('warns about a web page and a server without ranges', () => {
    const page = { ...info, kind: 'page' as const, resumable: false, status: 200 }
    expect(linkNotes({ status: 'ready', info: page, error: null }, null).map((n) => n.key)).toEqual(
      ['notes.page', 'notes.noRanges']
    )
  })

  it('reports too little free space', () => {
    expect(linkNotes({ status: 'ready', info, error: null }, 999)).toEqual([
      { level: 'error', key: 'notes.noSpace', params: { need: 1000, free: 999 } },
    ])
  })
})
