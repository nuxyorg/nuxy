// cspell:words nvme vfat exfat
import { describe, it, expect } from 'vitest'
import { parseDf, parseProcMounts } from '../utils/parse-df.ts'
import { DuTree, NulRecords, parseDuRecord, parseDuTotals } from '../utils/parse-du.ts'
import { parseFindFiles, parseFindMtimes, topBySize } from '../utils/parse-find.ts'
import { parseDust, parseGdu } from '../utils/parse-gdu.ts'
import {
  parseDockerDf,
  parseFlatpakSizes,
  parseHumanSize,
  parseJournalUsage,
  parsePaccacheDry,
} from '../utils/parse-tools.ts'
import {
  DF,
  DOCKER_DF,
  DU_FOLDER,
  DU_TOTALS,
  DUST_DEEP_JSON,
  DUST_JSON,
  FIND_FILES,
  FLATPAK_RUNTIMES,
  GDU_JSON,
  JOURNAL_USAGE,
  PACCACHE_DRY,
  PROC_MOUNTS,
} from './fixtures.ts'

describe('parseDf', () => {
  const parts = parseDf(DF)

  it('keeps real filesystems only', () => {
    expect(parts.map((p) => p.target)).toEqual([
      '/',
      '/mnt/photos',
      '/mnt/photos-snapshots',
      '/home',
      '/boot',
      '/run/media/user/My Disk',
    ])
  })

  it('reads the numbers and a mount point with a space', () => {
    expect(parts[0]).toMatchObject({
      source: '/dev/nvme0n1p6',
      fstype: 'ext4',
      size: 105089261568,
      used: 88697204736,
      avail: 11006570496,
    })
    expect(parts[5].target).toBe('/run/media/user/My Disk')
  })

  it('links mounts of the same device (bind mounts, btrfs subvolumes)', () => {
    expect(parts[1].sharedWith).toEqual(['/mnt/photos-snapshots'])
    expect(parts[2].sharedWith).toEqual(['/mnt/photos'])
    expect(parts[0].sharedWith).toEqual([])
  })

  it('survives garbage and an empty output', () => {
    expect(parseDf('')).toEqual([])
    expect(parseDf('df: /run/user/1000/gvfs: Permission denied\n')).toEqual([])
  })
})

describe('parseProcMounts', () => {
  it('decodes octal escapes and keeps every mount', () => {
    const m = parseProcMounts(PROC_MOUNTS)
    expect(m.find((x) => x.source === '/dev/sdb1')?.target).toBe('/run/media/user/My Disk')
    expect(m.map((x) => x.target)).toContain('/dev/shm')
    expect(m.find((x) => x.target === '/home')?.fstype).toBe('ext4')
  })
})

describe('du records', () => {
  it('splits NUL records across chunk boundaries', () => {
    const r = new NulRecords()
    expect(r.push('12\t/a')).toEqual([])
    expect(r.push('\0' + '34\t/b\nc\0' + '5')).toEqual(['12\t/a', '34\t/b\nc'])
    expect(r.end()).toEqual(['5'])
  })

  it('parses a record with a time, keeping tabs and newlines in the name', () => {
    expect(parseDuRecord('734\t1700000800\t/p/tab\tname', true)).toEqual({
      bytes: 734,
      mtimeMs: 1700000800000,
      path: '/p/tab\tname',
    })
    expect(parseDuRecord('8\t/p/line\nbreak', false)).toEqual({
      bytes: 8,
      mtimeMs: null,
      path: '/p/line\nbreak',
    })
  })

  it('ignores lines that are not records (stray stderr)', () => {
    expect(parseDuRecord("du: cannot read directory '/x': Permission denied", true)).toBeNull()
    expect(parseDuRecord('', false)).toBeNull()
    expect(parseDuRecord('12\trelative/path', false)).toBeNull()
  })

  it('DuTree collects children, the total and the last finished entry', () => {
    const f = new DuTree('/home/user/proj')
    const r = new NulRecords()
    // Stream in odd-sized chunks.
    for (let i = 0; i < DU_FOLDER.length; i += 7) {
      for (const rec of r.push(DU_FOLDER.slice(i, i + 7))) f.add(parseDuRecord(rec, true))
      if (i === 70) {
        expect(f.total).toBeNull()
        expect(f.children.size).toBeGreaterThan(0)
      }
    }
    for (const rec of r.end()) f.add(parseDuRecord(rec, true))
    expect(f.total).toBe(736080000)
    expect(f.children.get('node_modules')).toMatchObject({ bytes: 734003200 })
    expect(f.children.get('line\nbreak')?.bytes).toBe(8192)
    expect(f.children.get('name with spaces')?.bytes).toBe(12288)
    expect(f.children.get('tab\tname')?.bytes).toBe(734)
    expect(f.current).toBe('/home/user/proj')
  })

  it('DuTree keeps deeper levels under their parents and ignores outsiders', () => {
    const f = new DuTree('/r')
    f.add({ bytes: 1, mtimeMs: null, path: '/other/x' })
    f.add({ bytes: 1, mtimeMs: null, path: '/r/a/b' })
    f.add({ bytes: 2, mtimeMs: null, path: '/r/a' })
    expect([...f.children.keys()]).toEqual(['a'])
    expect([...f.childrenOf('/r/a').keys()]).toEqual(['b'])
    expect(f.folderPaths().sort()).toEqual(['/r', '/r/a'])
  })

  it('DuTree works on the root folder itself', () => {
    const f = new DuTree('/')
    f.add({ bytes: 5, mtimeMs: null, path: '/usr' })
    f.add({ bytes: 9, mtimeMs: null, path: '/' })
    expect(f.children.get('usr')?.bytes).toBe(5)
    expect(f.total).toBe(9)
  })

  it('parseDuTotals maps each path to its size', () => {
    const m = parseDuTotals(DU_TOTALS)
    expect(m.get('/home/user/.cache/pip')).toBe(1200000000)
    expect(m.get('/home/user/.npm/_cacache')).toBe(4096)
  })
})

describe('find output', () => {
  it('parses sizes, fractional times and names with spaces', () => {
    const files = parseFindFiles(FIND_FILES)
    expect(files).toHaveLength(3)
    expect(files[1]).toEqual({
      path: '/home/user/Videos/screen recording.mp4',
      bytes: 38000000000,
      mtimeMs: 1660000000250,
    })
  })

  it('topBySize keeps the biggest first', () => {
    const top = topBySize(parseFindFiles(FIND_FILES), 2)
    expect(top.map((f) => f.bytes)).toEqual([38000000000, 104857600])
  })

  it('parseFindMtimes reads time + path records', () => {
    expect(parseFindMtimes('1700000000.5\t/a/b c\0junk\0')).toEqual([
      { path: '/a/b c', mtimeMs: 1700000000500 },
    ])
  })
})

describe('gdu and dust', () => {
  it('gdu: children of the root with their subtree sizes, and nested folders', () => {
    const r = parseGdu(GDU_JSON, '/home/user/proj')
    expect(r).not.toBeNull()
    const byName = new Map(r!.children.map((c) => [c.name, c]))
    expect(byName.get('README.md')).toMatchObject({ bytes: 4096, isDir: false })
    expect(byName.get('node_modules')).toMatchObject({
      bytes: 4096 + 4096 + 4096 + 73728,
      isDir: true,
      mtimeMs: 1710000000000,
    })
    expect(byName.get('.git')).toMatchObject({ bytes: 4096, isDir: true })
    expect(r!.total).toBe(4096 + 4096 + 4096 + 4096 + 73728 + 4096)
    const nm = r!.folders.get('/home/user/proj/node_modules')
    expect(nm?.children.map((c) => c.name).sort()).toEqual(['a.js', 'lib'])
    expect(r!.folders.get('/home/user/proj/node_modules/lib')?.children[0]?.name).toBe('b.js')
  })

  it('gdu: rejects malformed output', () => {
    expect(parseGdu('not json', '/x')).toBeNull()
    expect(parseGdu('[1,2,{}]', '/x')).toBeNull()
  })

  it('dust: sizes in bytes or with units, full or relative names', () => {
    const r = parseDust(DUST_JSON, '/home/user/proj')
    expect(r?.total).toBe(86016)
    expect(r?.children.map((c) => [c.name, c.bytes])).toEqual([
      ['node_modules', 81920],
      ['README.md', 4096],
    ])
    expect(parseDust('nope', '/x')).toBeNull()
  })

  it('dust: nested children fill the folders map', () => {
    const r = parseDust(DUST_DEEP_JSON, '/home/user/proj')
    expect(
      r?.folders
        .get('/home/user/proj/node_modules')
        ?.children.map((c) => c.name)
        .sort()
    ).toEqual(['a.js', 'lib'])
  })
})

describe('tool outputs', () => {
  it('parseHumanSize handles decimal, binary and comma decimals', () => {
    expect(parseHumanSize('3.532GB')).toBe(3_532_000_000)
    expect(parseHumanSize('0B')).toBe(0)
    expect(parseHumanSize('462,0 MB')).toBe(462_000_000)
    expect(parseHumanSize('48.2M', true)).toBe(Math.round(48.2 * 1024 ** 2))
    expect(parseHumanSize('5.68 GiB')).toBe(Math.round(5.68 * 1024 ** 3))
    expect(parseHumanSize('4K', true)).toBe(4096)
    expect(parseHumanSize('163,3 kB')).toBe(163_300)
    expect(parseHumanSize('lots')).toBeNull()
  })

  it('parseDockerDf reads each type', () => {
    const d = parseDockerDf(DOCKER_DF)
    expect(d.images).toEqual({ size: 23_080_000_000, reclaimable: 3_532_000_000 })
    expect(d.containers.reclaimable).toBe(0)
    expect(d.volumes.reclaimable).toBe(1_347_000_000)
    expect(d.buildCache).toEqual({ size: 5_848_000_000, reclaimable: 1_234_000_000 })
    expect(parseDockerDf('').images.size).toBe(0)
  })

  it('parseJournalUsage reads binary units', () => {
    expect(parseJournalUsage(JOURNAL_USAGE)).toBe(Math.round(48.2 * 1024 ** 2))
    expect(parseJournalUsage('nothing')).toBeNull()
  })

  it('parsePaccacheDry reads the candidate count and the space saved', () => {
    expect(parsePaccacheDry(PACCACHE_DRY)).toEqual({
      count: 1079,
      bytes: Math.round(5.68 * 1024 ** 3),
    })
    expect(parsePaccacheDry('==> no candidate packages found for pruning')).toEqual({
      count: 0,
      bytes: 0,
    })
  })

  it('parseFlatpakSizes reads ref and size columns', () => {
    const m = parseFlatpakSizes(FLATPAK_RUNTIMES)
    expect(m.get('org.gnome.Platform/x86_64/50')).toBe(1_100_000_000)
    expect(m.get('org.freedesktop.Platform/x86_64/24.08')).toBe(650_500_000)
  })
})
