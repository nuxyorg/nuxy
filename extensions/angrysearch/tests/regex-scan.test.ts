import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import type { DbHandle } from '@nuxyorg/core'
import { registerRegexFunction, regexScan } from '../regex-scan.ts'

function makeDb(paths: string[]): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  // Same schema updateDatabase builds.
  db.exec('CREATE VIRTUAL TABLE angry_table USING fts4(directory, path)')
  const insert = db.prepare('INSERT INTO angry_table VALUES (?, ?)')
  for (const p of paths) insert.run(p.endsWith('/') ? '1' : '0', p)
  registerRegexFunction(db as unknown as DbHandle)
  return db
}

const PATHS = [
  '/a/one.gif',
  '/a/two.png',
  '/b/three.gif',
  '/b/four.txt',
  '/c/five.GIF',
  '/c/dir/',
  '/d/six.gif',
]

describe('regexScan', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = makeDb(PATHS)
  })

  afterEach(() => {
    db.close()
  })

  const scan = (pattern: string, limit: number, isStale = () => false, chunkSize = 2) =>
    regexScan(db as unknown as DbHandle, pattern, limit, isStale, chunkSize)

  it('finds case-insensitive matches across several chunks, in index order', async () => {
    const rows = await scan('\\.gif$', 10)
    expect(rows?.map((r) => r.path)).toEqual([
      '/a/one.gif',
      '/b/three.gif',
      '/c/five.GIF',
      '/d/six.gif',
    ])
  })

  it('returns the directory flag with each row', async () => {
    const rows = await scan('/dir/$', 10)
    expect(rows).toEqual([{ path: '/c/dir/', directory: '1' }])
  })

  it('stops at the limit', async () => {
    const rows = await scan('\\.gif$', 2)
    expect(rows?.map((r) => r.path)).toEqual(['/a/one.gif', '/b/three.gif'])
  })

  it('returns an empty list for an empty index', async () => {
    const empty = makeDb([])
    const rows = await regexScan(empty as unknown as DbHandle, 'x', 10, () => false, 2)
    empty.close()
    expect(rows).toEqual([])
  })

  it('gives up with null once a newer search makes it stale, skipping the remaining chunks', async () => {
    let chunksChecked = 0
    const rows = await scan('\\.gif$', 10, () => ++chunksChecked > 1)
    expect(rows).toBeNull()
    expect(chunksChecked).toBe(2)
  })

  it('yields to the event loop between chunks so new requests can arrive', async () => {
    let ticked = false
    setImmediate(() => {
      ticked = true
    })
    let sawTickMidScan = false
    await scan('nomatch', 10, () => {
      if (ticked) sawTickMidScan = true
      return false
    })
    expect(sawTickMidScan).toBe(true)
  })
})
