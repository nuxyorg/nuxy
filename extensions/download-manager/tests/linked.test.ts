import { describe, it, expect } from 'vitest'
import { groupSegments, orderLinked } from '../utils/linked.ts'
import { groupDownloadsByDate } from '../utils/group-by-date.ts'
import type { DownloadItem } from '../types.ts'

function item(id: string, createdAt: string, extra: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id,
    url: 'https://x',
    fileName: id,
    filePath: '',
    status: 'downloading',
    bytesDownloaded: 0,
    totalBytes: null,
    speedBps: 0,
    error: null,
    createdAt,
    updatedAt: createdAt,
    thumbnail: null,
    ...extra,
  }
}

const out = (id: string, at: string, extra: Partial<DownloadItem> = {}) =>
  item(id, at, { group: { id: 'g', role: 'output' }, ...extra })
const part = (id: string, at: string, extra: Partial<DownloadItem> = {}) =>
  item(id, at, { group: { id: 'g', role: 'part' }, ...extra })

describe('orderLinked', () => {
  it('newest first, each output followed by its parts in download order', () => {
    const items = [
      item('old', '2026-06-01T00:00:00Z'),
      part('p2', '2026-06-20T10:02:00Z'),
      out('o', '2026-06-20T10:00:00Z'),
      item('new', '2026-06-20T11:00:00Z'),
      part('p1', '2026-06-20T10:01:00Z'),
    ]
    expect(orderLinked(items).map((i) => i.id)).toEqual(['new', 'o', 'p1', 'p2', 'old'])
  })

  it('keeps parts whose output is not listed (e.g. filtered out) by their own date', () => {
    const items = [part('p1', '2026-06-20T10:01:00Z'), item('a', '2026-06-20T09:00:00Z')]
    expect(orderLinked(items).map((i) => i.id)).toEqual(['p1', 'a'])
  })
})

describe('groupDownloadsByDate with parts', () => {
  it('puts parts in the date bucket of their output', () => {
    // Local times: the bucket boundary is local midnight.
    const now = new Date(2026, 5, 20, 12)
    const items = orderLinked([
      out('o', new Date(2026, 5, 19, 23, 59).toISOString()),
      part('p1', new Date(2026, 5, 20, 0, 1).toISOString()),
    ])
    const groups = groupDownloadsByDate(items, (k) => k, now)
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['date.yesterday', ['o', 'p1']],
    ])
  })
})

describe('groupSegments', () => {
  it('one segment per part: its bytes, or full once done', () => {
    const items = [
      out('o', '2026-06-20T10:00:00Z'),
      part('p1', '2026-06-20T10:01:00Z', {
        status: 'completed',
        bytesDownloaded: 5,
        totalBytes: 10,
      }),
      part('p2', '2026-06-20T10:02:00Z', { bytesDownloaded: 3, totalBytes: 12 }),
      part('p3', '2026-06-20T10:03:00Z', { bytesDownloaded: 0, totalBytes: null }),
      item('other', '2026-06-20T10:00:00Z'),
    ]
    expect(groupSegments(items, 'g')).toEqual([
      { value: 1, max: 1 },
      { value: 3, max: 12 },
      { value: 0, max: null },
    ])
  })

  it('no parts, no segments', () => {
    expect(groupSegments([out('o', '2026-06-20T10:00:00Z')], 'g')).toEqual([])
  })
})
