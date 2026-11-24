import { describe, it, expect } from 'vitest'
import { explainGap, parseLsofDeleted, parseSnapperList } from '../utils/discrepancy.ts'
import type { Partition } from '../types.ts'
import { LSOF_DELETED, SNAPPER_LIST } from './fixtures.ts'

const GB = 1e9

function part(over: Partial<Partition> = {}): Partition {
  return {
    source: '/dev/sda2',
    fstype: 'btrfs',
    size: 1000 * GB,
    used: 480 * GB,
    avail: 520 * GB,
    target: '/',
    sharedWith: [],
    ...over,
  }
}

describe('parseLsofDeleted', () => {
  it('reads processes holding deleted files, skipping memfd', () => {
    const files = parseLsofDeleted(LSOF_DELETED)
    expect(files.map((f) => f.path)).toEqual([
      '/var/log/app/huge.log',
      '/var/log/app/small.log',
      '/home/user/.cache/x/tmp',
      '/dev/shm/PostgreSQL.123',
    ])
    expect(files[0]).toEqual({
      pid: 2200,
      command: 'java',
      bytes: 9000000000,
      path: '/var/log/app/huge.log',
    })
  })
})

describe('parseSnapperList', () => {
  it('counts snapshots without the current state (0)', () => {
    expect(parseSnapperList(SNAPPER_LIST)).toBe(3)
    expect(parseSnapperList('')).toBe(0)
  })
})

describe('explainGap', () => {
  const mounts = ['/', '/home', '/dev/shm', '/var/log']

  it('returns null when the numbers agree', () => {
    expect(
      explainGap({
        partition: part(),
        scannedBytes: 479.5 * GB,
        snapshots: null,
        deleted: [],
        mounts,
      })
    ).toBeNull()
  })

  it('btrfs with snapper snapshots', () => {
    const g = explainGap({
      partition: part(),
      scannedBytes: 310 * GB,
      snapshots: { tool: 'snapper', count: 24 },
      deleted: [],
      mounts,
    })
    expect(g?.gapBytes).toBe(170 * GB)
    expect(g?.reasons[0]).toEqual({ kind: 'snapshots', tool: 'snapper', count: 24 })
  })

  it('btrfs without snapper still names snapshots as a possibility', () => {
    const g = explainGap({
      partition: part(),
      scannedBytes: 310 * GB,
      snapshots: null,
      deleted: [],
      mounts,
    })
    expect(g?.reasons).toContainEqual({ kind: 'snapshots', tool: null, count: null })
  })

  it('deleted-but-open files on this filesystem only, biggest first', () => {
    const g = explainGap({
      partition: part({ fstype: 'ext4', target: '/' }),
      scannedBytes: 400 * GB,
      snapshots: null,
      deleted: parseLsofDeleted(LSOF_DELETED),
      mounts,
    })
    // /var/log is another mount, /dev/shm is tmpfs, /home is another mount.
    expect(g?.reasons.find((x) => x.kind === 'deleted-open')).toBeUndefined()
    const g2 = explainGap({
      partition: part({ fstype: 'ext4', target: '/' }),
      scannedBytes: 400 * GB,
      snapshots: null,
      deleted: parseLsofDeleted(LSOF_DELETED),
      mounts: ['/', '/home', '/dev/shm'],
    })
    const r2 = g2?.reasons.find((x) => x.kind === 'deleted-open')
    if (r2?.kind !== 'deleted-open') throw new Error('kind')
    expect(r2.files.map((f) => f.command)).toEqual(['java', 'java'])
    expect(r2.bytes).toBe(9000001000)
  })

  it('ext4 reserved blocks from size − used − avail', () => {
    const g = explainGap({
      partition: part({ fstype: 'ext4', size: 100 * GB, used: 90 * GB, avail: 5 * GB }),
      scannedBytes: 80 * GB,
      snapshots: null,
      deleted: [],
      mounts,
    })
    expect(g?.reasons).toContainEqual({ kind: 'reserved', bytes: 5 * GB })
  })

  it('names the other mounts of the same device and unreadable folders', () => {
    const g = explainGap({
      partition: part({ sharedWith: ['/home', '/var/log'] }),
      scannedBytes: 100 * GB,
      snapshots: null,
      deleted: [],
      mounts,
    })
    expect(g?.reasons).toContainEqual({ kind: 'shared', mounts: ['/home', '/var/log'] })
    expect(g?.reasons.at(-1)).toEqual({ kind: 'unreadable' })
  })
})
