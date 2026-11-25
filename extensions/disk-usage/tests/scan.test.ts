import { describe, it, expect, beforeEach } from 'vitest'
import { folderCommands, largestCommand, ScanJob } from '../utils/scan.ts'
import { ScanCache, FRESH_MS, MAX_AGE_MS } from '../utils/cache.ts'
import { DU_FOLDER, DUST_JSON, FIND_FILES, GDU_JSON } from './fixtures.ts'
import { fakeSpawn } from './fake-spawn.ts'

let fake: ReturnType<typeof fakeSpawn>
let now: number
const deps = () => ({ spawn: fake.spawn, now: () => now })
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

beforeEach(() => {
  fake = fakeSpawn()
  now = 1_000_000
})

describe('commands', () => {
  it('du: depth 4, one filesystem, NUL-separated, bytes on disk, with times, under timeout', () => {
    const [du] = folderCommands('du', '/home/user/proj', { cross: false, limitSecs: 600 })
    expect(du.cmd).toBe('timeout')
    expect(du.args).toEqual([
      '-k',
      '5',
      '600',
      'du',
      '-0',
      '-a',
      '-x',
      '-B1',
      '--max-depth=4',
      '--time',
      '--time-style=+%s',
      '--',
      '/home/user/proj',
    ])
    const [cross] = folderCommands('du', '/p', { cross: true, limitSecs: 60 })
    expect(cross.args).not.toContain('-x')
  })

  it('gdu and dust fall back to du', () => {
    const gdu = folderCommands('gdu', '/p', { cross: false, limitSecs: 60 })
    expect(gdu.map((c) => c.scanner)).toEqual(['gdu', 'du'])
    expect(gdu[0].args).toEqual(['-k', '5', '60', 'gdu', '-n', '-x', '-o-', '/p'])
    const dust = folderCommands('dust', '/p', { cross: true, limitSecs: 60 })
    expect(dust[0].args.slice(3)).toEqual([
      'dust',
      '-j',
      '-o',
      'b',
      '-d',
      '4',
      '-p',
      '-P',
      '-n',
      '100000',
      '/p',
    ])
  })

  it('largest: find files over 50 MB on one filesystem', () => {
    const c = largestCommand('/home/user', 120)
    expect(c.args.slice(3)).toEqual([
      'find',
      '/home/user',
      '-xdev',
      '-type',
      'f',
      '-size',
      '+50M',
      '-printf',
      '%s\\t%T@\\t%p\\0',
    ])
  })
})

describe('ScanJob', () => {
  const isDir = new Map([
    ['node_modules', true],
    ['.git', true],
    ['README.md', false],
  ])

  function folderJob(scanner: 'du' | 'gdu' | 'dust' = 'du') {
    return new ScanJob(
      {
        id: 'j1',
        kind: 'folder',
        path: '/home/user/proj',
        commands: folderCommands(scanner, '/home/user/proj', { cross: false, limitSecs: 60 }),
        isDir,
      },
      deps()
    )
  }

  it('streams partial results while du runs, then the total', async () => {
    const job = folderJob()
    job.start()
    expect(fake.procs).toHaveLength(1)
    const p = fake.procs[0]
    // Cut after the depth-1 `node_modules` line (not the nested `node_modules/…` lines).
    const marker = '\t/home/user/proj/node_modules\0'
    const half = DU_FOLDER.indexOf(marker) + marker.length
    p.emit(DU_FOLDER.slice(0, half))
    let s = job.snapshot()
    expect(s.state).toBe('running')
    expect(s.total).toBeNull()
    expect(s.entries.map((e) => e.name)).toContain('node_modules')
    expect(s.entries.map((e) => e.name)).toContain('README.md')
    expect(s.current).toBe('/home/user/proj/node_modules')
    // Nested folder is already sized from the same stream.
    expect(job.childrenOf('/home/user/proj/node_modules')?.entries.map((e) => e.name)).toEqual(
      expect.arrayContaining(['lib', 'a.js'])
    )
    now += 1500
    p.emit(DU_FOLDER.slice(half))
    p.close(0)
    await job.done
    s = job.snapshot()
    expect(s.state).toBe('done')
    expect(s.total).toBe(736080000)
    expect(s.entries[0]).toMatchObject({ name: 'node_modules', isDir: true, bytes: 734003200 })
    expect(s.entries.find((e) => e.name === 'README.md')?.isDir).toBe(false)
    expect(s.elapsedMs).toBe(1500)
    expect(s.scanner).toBe('du')
    const cached = job
      .folderCache()
      .map((c) => c.path)
      .sort()
    expect(cached).toEqual(
      expect.arrayContaining([
        '/home/user/proj',
        '/home/user/proj/node_modules',
        '/home/user/proj/node_modules/lib',
      ])
    )
  })

  it('gdu folderCache includes nested directories from one export', async () => {
    const job = folderJob('gdu')
    job.start()
    fake.procs[0].emit(GDU_JSON)
    fake.procs[0].close(0)
    await job.done
    const paths = job
      .folderCache()
      .map((c) => c.path)
      .sort()
    expect(paths).toEqual(
      expect.arrayContaining([
        '/home/user/proj',
        '/home/user/proj/node_modules',
        '/home/user/proj/node_modules/lib',
      ])
    )
    expect(job.childrenOf('/home/user/proj/node_modules/lib')?.entries[0]?.name).toBe('b.js')
  })

  it('cancel kills the process and keeps the partial result', async () => {
    const job = folderJob()
    job.start()
    fake.procs[0].emit(DU_FOLDER.slice(0, 60))
    job.cancel()
    expect(fake.procs[0].kill).toHaveBeenCalledWith('SIGTERM')
    await job.done
    expect(job.snapshot().state).toBe('cancelled')
    // A late close code does not revive it.
    fake.procs[0].close(0)
    expect(job.snapshot().state).toBe('cancelled')
  })

  it('du exit 1 (unreadable folders) is done but partial', async () => {
    const job = folderJob()
    job.start()
    fake.procs[0].emit(DU_FOLDER)
    fake.procs[0].close(1)
    await job.done
    expect(job.snapshot()).toMatchObject({ state: 'done', partial: true })
  })

  it('timeout (124) fails, 127 is a missing program', async () => {
    const a = folderJob()
    a.start()
    fake.procs[0].close(124)
    await a.done
    expect(a.snapshot()).toMatchObject({ state: 'failed', error: 'timeout' })
    const b = folderJob()
    b.start()
    fake.procs[1].close(127)
    await b.done
    expect(b.snapshot()).toMatchObject({
      state: 'missing',
      missing: { program: 'du', pkg: 'coreutils' },
    })
  })

  it('gdu: parses the export at the end', async () => {
    const job = folderJob('gdu')
    job.start()
    fake.procs[0].emit(GDU_JSON.slice(0, 50))
    expect(job.snapshot().entries).toEqual([])
    fake.procs[0].emit(GDU_JSON.slice(50))
    fake.procs[0].close(0)
    await job.done
    const s = job.snapshot()
    expect(s.scanner).toBe('gdu')
    expect(s.state).toBe('done')
    expect(s.entries[0].name).toBe('node_modules')
  })

  it('dust output parses too', async () => {
    const job = folderJob('dust')
    job.start()
    fake.procs[0].emit(DUST_JSON)
    fake.procs[0].close(0)
    await job.done
    expect(job.snapshot().total).toBe(86016)
  })

  it('a failing gdu falls back to du', async () => {
    const job = folderJob('gdu')
    job.start()
    fake.procs[0].emit('garbage')
    fake.procs[0].close(0)
    await flush()
    expect(fake.procs).toHaveLength(2)
    expect(fake.procs[1].args).toContain('du')
    fake.procs[1].emit(DU_FOLDER)
    fake.procs[1].close(0)
    await job.done
    expect(job.snapshot()).toMatchObject({ state: 'done', scanner: 'du', total: 736080000 })
  })

  it('largest: top files by size as they stream', async () => {
    const job = new ScanJob(
      {
        id: 'l1',
        kind: 'largest',
        path: '/home/user',
        commands: [largestCommand('/home/user', 60)],
        isDir: new Map(),
      },
      deps()
    )
    job.start()
    fake.procs[0].emit(FIND_FILES)
    expect(job.snapshot().entries[0]).toMatchObject({
      name: 'screen recording.mp4',
      path: '/home/user/Videos/screen recording.mp4',
      isDir: false,
    })
    fake.procs[0].close(1)
    await job.done
    expect(job.snapshot()).toMatchObject({ state: 'done', partial: true, scanner: 'find' })
  })
})

describe('ScanCache', () => {
  function store() {
    const data: Record<string, unknown> = {}
    return {
      data,
      read: async <T>(f: string) => (data[f] ?? null) as T | null,
      write: async <T>(f: string, v: T) => {
        data[f] = JSON.parse(JSON.stringify(v))
      },
    }
  }

  const entry = (at: number) => ({
    at,
    path: '/p',
    scanner: 'du' as const,
    total: 10,
    elapsedMs: 5,
    partial: false,
    entries: [{ name: 'a', path: '/p/a', bytes: 10, mtimeMs: null, isDir: true }],
  })

  it('round-trips through storage and knows when a result is fresh', async () => {
    const s = store()
    const c = new ScanCache(s)
    await c.put(entry(now))
    const again = new ScanCache(s)
    const hit = await again.get('/p', now + 1000)
    expect(hit?.total).toBe(10)
    expect(ScanCache.isFresh(hit!, now + FRESH_MS - 1)).toBe(true)
    expect(ScanCache.isFresh(hit!, now + FRESH_MS + 1)).toBe(false)
  })

  it('drops results older than the max age', async () => {
    const c = new ScanCache(store())
    await c.put(entry(now))
    expect(await c.get('/p', now + MAX_AGE_MS + 1)).toBeNull()
  })

  it('keeps at most the newest folders, and the biggest entries of each', async () => {
    const s = store()
    const c = new ScanCache(s, { maxFolders: 2, maxEntries: 1 })
    await c.put({ ...entry(1), path: '/a' })
    await c.put({ ...entry(2), path: '/b' })
    await c.put({
      ...entry(3),
      path: '/c',
      entries: [
        { name: 'x', path: '/c/x', bytes: 1, mtimeMs: null, isDir: false },
        { name: 'y', path: '/c/y', bytes: 9, mtimeMs: null, isDir: false },
      ],
    })
    expect(await c.get('/a', 4)).toBeNull()
    expect((await c.get('/c', 4))?.entries.map((e) => e.name)).toEqual(['y'])
  })

  it('invalidate forgets a folder and its parents', async () => {
    const c = new ScanCache(store())
    await c.put({ ...entry(now), path: '/home/user' })
    await c.put({ ...entry(now), path: '/home/user/proj' })
    await c.put({ ...entry(now), path: '/home/other' })
    await c.invalidate('/home/user/proj/node_modules')
    expect(await c.get('/home/user', now)).toBeNull()
    expect(await c.get('/home/user/proj', now)).toBeNull()
    expect(await c.get('/home/other', now)).not.toBeNull()
  })
})
