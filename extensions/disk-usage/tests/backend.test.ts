// cspell:words alanı realpath
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createDiskUsage, type DiskUsageEnv } from '../backend.ts'
import manifest from '../manifest.json'
import type { ActionResult, CandidatesReply, ScanReply, ScanStatus } from '../types.ts'
import { DF, DU_FOLDER, PROC_MOUNTS } from './fixtures.ts'
import { fakeSpawn } from './fake-spawn.ts'

type Reply = { stdout?: string; stderr?: string; code?: number }

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let programs: Record<string, (args: string[]) => Reply>
let calls: Array<{ prog: string; args: string[]; secs: number }>
let settings: Record<string, unknown>
let storage: Record<string, unknown>
let files: Record<string, string>
let existing: Set<string>
let spawner: ReturnType<typeof fakeSpawn>
let now: number

const HOME = '/home/user'
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

function setup(env: Partial<DiskUsageEnv> = {}): void {
  calls = []
  settings = {}
  storage = {}
  now = Date.UTC(2026, 10, 24, 12)
  spawner = fakeSpawn()
  files = { '/proc/mounts': PROC_MOUNTS }
  existing = new Set(['/usr/bin/pkexec', '/usr/bin/gio'])
  programs = {
    df: () => ({ stdout: DF }),
    gio: () => ({}),
    realpath: (args) => ({
      stdout: args
        .slice(args.indexOf('--') + 1)
        .map((p) => `${p}\0`)
        .join(''),
    }),
  }
  ;({ core, handlers, publicChannels } = createMockCore({
    elevate: {
      run: vi.fn(
        async ({
          cmd,
          args,
          timeoutSecs,
        }: {
          cmd: string
          args: string[]
          timeoutSecs: number
        }) => {
          calls.push({ prog: '/usr/bin/pkexec', args: [cmd, ...args], secs: timeoutSecs })
          const h = programs['/usr/bin/pkexec']
          const r: { stdout?: string; stderr?: string; code?: number } = h
            ? await h([cmd, ...args])
            : { code: 127 }
          return {
            stdout: r.stdout ?? '',
            stderr: r.stderr ?? '',
            code: r.code ?? 0,
            viaSession: false,
          }
        }
      ),
      status: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    },
    fs: {
      readMany: vi.fn(async (paths: string[]) =>
        paths.map((p) => ({
          path: p,
          content: files[p] ?? null,
          error: files[p] ? undefined : 'ENOENT',
        }))
      ),
      readDir: vi.fn(async (p: string) => {
        if (p === `${HOME}/proj`) {
          return [
            { name: 'node_modules', isDir: true },
            { name: 'README.md', isDir: false },
            { name: '.git', isDir: true },
          ]
        }
        if (p === `${HOME}/proj/node_modules`) {
          return [
            { name: 'lib', isDir: true },
            { name: 'a.js', isDir: false },
          ]
        }
        return []
      }),
      fileExists: vi.fn(async (p: string) => existing.has(p)),
      homedir: vi.fn(() => HOME),
    },
    shell: {
      open: vi.fn(async () => {}),
      spawn: spawner.spawn,
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , secs, prog, ...rest] = args
        calls.push({ prog, args: rest, secs: Number(secs) })
        const h = programs[prog]
        if (!h) return { stdout: '', stderr: '', code: 127 }
        const r = h(rest)
        return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', code: r.code ?? 0 }
      }),
    },
    storage: {
      read: vi.fn(async (f: string) => storage[f] ?? null),
      write: vi.fn(async (f: string, v: unknown) => {
        storage[f] = JSON.parse(JSON.stringify(v))
      }),
    },
    settings: { read: vi.fn(async (k: string) => settings[k] ?? null), write: vi.fn() },
    i18n: {
      locale: 'en',
      dir: 'ltr',
      t: vi.fn((key: string, vars?: Record<string, unknown>) =>
        vars ? `${key} ${JSON.stringify(vars)}` : key
      ),
    },
  }))
  createDiskUsage(core, { now: () => now, pathDirs: ['/usr/bin'], ...env })
}

const scan = (payload: object) => handlers.scan(payload) as Promise<ScanReply>
const status = (id: string) => handlers.scanStatus({ id }) as Promise<ScanStatus>
const trash = (path: string) => handlers.trash({ path }) as Promise<ActionResult>

describe('disk-usage backend', () => {
  beforeEach(() => setup())

  it('registers a tool and a provider; public eval, open and diagSummary', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'disk-usage' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'disk-usage' })
    expect([...publicChannels].sort()).toEqual(['diagSummary', 'eval', 'open'])
    expect([...manifest.ipc.public].sort()).toEqual(['diagSummary', 'eval', 'open'])
    expect(manifest.capabilities.callable).toBe(true)
    expect((manifest as { listedUnder?: string }).listedUnder).toBe('com.nuxy.pc-health')
    expect([...manifest.permissions].sort()).toEqual(['elevate', 'fs', 'shell', 'storage'])
  })

  it('does nothing until asked: no timers, no processes', () => {
    vi.useFakeTimers()
    try {
      setup()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    expect(spawner.spawn).not.toHaveBeenCalled()
    expect(core.shell.exec).not.toHaveBeenCalled()
  })

  describe('partitions', () => {
    it('runs df under a time limit and returns real filesystems', async () => {
      const r = await handlers.partitions()
      expect(calls[0].prog).toBe('df')
      expect(calls[0].secs).toBeLessThanOrEqual(10)
      expect(r.partitions.map((p: any) => p.target)).toContain('/home')
      expect(r.home).toBe(HOME)
    })

    it('df missing: "required" instead of a crash', async () => {
      delete programs.df
      const r = await handlers.partitions()
      expect(r.partitions).toEqual([])
      expect(r.missing).toEqual({ program: 'df', pkg: 'coreutils' })
    })
  })

  describe('scan', () => {
    it('spawns du under timeout, streams, finishes and caches', async () => {
      const r = await scan({ path: `${HOME}/proj` })
      expect(r.jobId).toBeTruthy()
      expect(spawner.procs).toHaveLength(1)
      const p = spawner.procs[0]
      expect(p.cmd).toBe('timeout')
      expect(p.args).toContain('du')
      p.emit(DU_FOLDER.slice(0, DU_FOLDER.indexOf('node_modules') + 14))
      const mid = await status(r.jobId!)
      expect(mid.state).toBe('running')
      expect(mid.entries.map((e) => e.name)).toContain('node_modules')
      p.emit(DU_FOLDER.slice(DU_FOLDER.indexOf('node_modules') + 14))
      p.close(0)
      await flush()
      const done = await status(r.jobId!)
      expect(done.state).toBe('done')
      expect(done.total).toBe(736080000)
      expect((storage['scans.json'] as any).folders[`${HOME}/proj`]).toBeDefined()
    })

    it('hides dot-entries when showHidden is off (they still count in the total)', async () => {
      settings.showHidden = false
      const r = await scan({ path: `${HOME}/proj` })
      spawner.procs[0].emit(DU_FOLDER)
      spawner.procs[0].close(0)
      await flush()
      const s = await status(r.jobId!)
      expect(s.entries.map((e) => e.name)).not.toContain('.git')
      expect(s.total).toBe(736080000)
    })

    it('a fresh cached result answers without a new scan; force rescans', async () => {
      const r = await scan({ path: `${HOME}/proj` })
      spawner.procs[0].emit(DU_FOLDER)
      spawner.procs[0].close(0)
      await flush()
      now += 60_000
      const again = await scan({ path: `${HOME}/proj` })
      expect(again.jobId).toBeNull()
      expect(again.status.cachedAt).toBe(now - 60_000)
      expect(again.status.total).toBe(736080000)
      expect(spawner.procs).toHaveLength(1)
      const forced = await scan({ path: `${HOME}/proj`, force: true })
      expect(forced.jobId).toBeTruthy()
      expect(spawner.procs).toHaveLength(2)
      // Old cached numbers are shown while the rescan runs.
      expect(forced.status.entries.length).toBeGreaterThan(0)
      void r
    })

    it('cancel kills the scan; stop (tool closed) kills every scan', async () => {
      const a = await scan({ path: `${HOME}/proj` })
      expect(await handlers.cancel({ id: a.jobId })).toEqual({ ok: true })
      expect(spawner.procs[0].kill).toHaveBeenCalled()
      await flush()
      expect((await status(a.jobId!)).state).toBe('cancelled')
      await scan({ path: `${HOME}/other` })
      await handlers.largest({ path: HOME })
      await handlers.stop()
      expect(spawner.procs[1].kill).toHaveBeenCalled()
      expect(spawner.procs[2].kill).toHaveBeenCalled()
    })

    it('a new folder scan replaces the running one', async () => {
      await scan({ path: `${HOME}/a` })
      await scan({ path: `${HOME}/b` })
      expect(spawner.procs[0].kill).toHaveBeenCalled()
      expect(spawner.procs[1].kill).not.toHaveBeenCalled()
    })

    it('lists names immediately with unknown sizes, then fills them in', async () => {
      const r = await scan({ path: `${HOME}/proj` })
      expect(r.status.entries.map((e) => e.name)).toEqual(
        expect.arrayContaining(['node_modules', 'README.md', '.git'])
      )
      expect(r.status.entries.every((e) => e.bytes === null)).toBe(true)
      spawner.procs[0].emit(DU_FOLDER)
      spawner.procs[0].close(0)
      await flush()
      const done = await status(r.jobId!)
      expect(done.entries.find((e) => e.name === 'node_modules')?.bytes).toBe(734003200)
    })

    it('opening an unsized child cancels the parent and scans the child first', async () => {
      const parent = await scan({ path: `${HOME}/proj` })
      const child = await scan({ path: `${HOME}/proj/node_modules` })
      expect(spawner.procs[0].kill).toHaveBeenCalled()
      expect(child.jobId).not.toBe(parent.jobId)
      expect(child.status.path).toBe(`${HOME}/proj/node_modules`)
      expect(spawner.procs[1].args).toEqual(expect.arrayContaining([`${HOME}/proj/node_modules`]))
    })

    it('opening a child already sized by the parent keeps that job', async () => {
      const parent = await scan({ path: `${HOME}/proj` })
      spawner.procs[0].emit(DU_FOLDER)
      const child = await scan({ path: `${HOME}/proj/node_modules` })
      expect(spawner.procs[0].kill).not.toHaveBeenCalled()
      expect(child.jobId).toBe(parent.jobId)
      expect(child.status.path).toBe(`${HOME}/proj/node_modules`)
      expect(child.status.entries.find((e) => e.name === 'lib')?.bytes).toBe(77824)
      spawner.procs[0].close(0)
      await flush()
      expect((storage['scans.json'] as any).folders[`${HOME}/proj/node_modules`]).toBeDefined()
      expect((storage['scans.json'] as any).folders[`${HOME}/proj/node_modules/lib`]).toBeDefined()
    })

    it('after a deep finish, a child path answers from cache without a new scan', async () => {
      const r = await scan({ path: `${HOME}/proj` })
      spawner.procs[0].emit(DU_FOLDER)
      spawner.procs[0].close(0)
      await flush()
      now += 60_000
      const child = await scan({ path: `${HOME}/proj/node_modules` })
      expect(child.jobId).toBeNull()
      expect(child.status.entries.find((e) => e.name === 'lib')?.bytes).toBe(77824)
      expect(spawner.procs).toHaveLength(1)
      void r
    })

    it('cache hits restore isDir from readDir so max-depth folders stay openable', async () => {
      // A parent --max-depth scan caches leaf folders without children → isDir false.
      storage['scans.json'] = {
        folders: {
          [`${HOME}/proj/node_modules`]: {
            at: now,
            path: `${HOME}/proj/node_modules`,
            scanner: 'du',
            total: 734003200,
            elapsedMs: 1,
            partial: false,
            entries: [
              {
                name: 'lib',
                path: `${HOME}/proj/node_modules/lib`,
                bytes: 77824,
                mtimeMs: null,
                isDir: false,
              },
              {
                name: 'a.js',
                path: `${HOME}/proj/node_modules/a.js`,
                bytes: 4096,
                mtimeMs: null,
                isDir: false,
              },
            ],
          },
        },
      }
      const child = await scan({ path: `${HOME}/proj/node_modules` })
      expect(child.jobId).toBeNull()
      expect(child.status.entries.find((e) => e.name === 'lib')).toMatchObject({
        isDir: true,
        bytes: 77824,
      })
      expect(child.status.entries.find((e) => e.name === 'a.js')).toMatchObject({ isDir: false })
    })

    it('refuses relative paths and other users’ homes', async () => {
      await expect(scan({ path: 'relative' })).rejects.toThrow()
      await expect(scan({ path: '/home/other' })).rejects.toThrow()
      expect(spawner.spawn).not.toHaveBeenCalled()
    })

    it('uses gdu when installed', async () => {
      existing.add('/usr/bin/gdu')
      await scan({ path: `${HOME}/proj` })
      expect(spawner.procs[0].args).toContain('gdu')
    })

    it('marks entries the guard refuses', async () => {
      const r = await scan({ path: '/' })
      spawner.procs[0].emit('100\t1\t/usr\0' + `200\t1\t/home\0`)
      const s = await status(r.jobId!)
      expect(s.entries.find((e) => e.name === 'usr')?.blocked).toBe('system')
      expect(s.entries.find((e) => e.name === 'home')?.blocked).toBe('system')
    })

    it('explains a df/du gap when a mount point is scanned', async () => {
      programs.lsof = () => ({ stdout: '' })
      const r = await scan({ path: '/home' })
      // df says 797 GB used on /home; the scan adds up to 500 GB.
      spawner.procs[0].emit(`500000000000\t1\t/home\0`)
      spawner.procs[0].close(0)
      await flush()
      await flush()
      const s = await status(r.jobId!)
      expect(s.gap?.gapBytes).toBe(797977317376 - 500000000000)
      expect(s.gap?.reasons.map((x) => x.kind)).toContain('unreadable')
    })
  })

  describe('trash', () => {
    it('never trashes system paths, $HOME or a mount point; gio is not even called', async () => {
      for (const p of [
        '/',
        '/usr',
        '/etc',
        '/boot',
        '/var/lib',
        HOME,
        `${HOME}/mnt/usb`,
        `${HOME}/../../usr`,
      ]) {
        const r = await trash(p)
        expect(r.outcome, p).toBe('blocked')
      }
      expect(calls.filter((c) => c.prog === 'gio')).toEqual([])
    })

    it('resolves the parent folder: a symlink into /etc is refused', async () => {
      programs.realpath = () => ({ stdout: '/etc\0' })
      const r = await trash(`${HOME}/link/passwd`)
      expect(r).toMatchObject({ outcome: 'blocked', reason: 'symlink' })
      expect(calls.filter((c) => c.prog === 'gio')).toEqual([])
    })

    it('moves an ordinary path to the trash with gio, showing the command', async () => {
      const r = await trash(`${HOME}/proj/node_modules`)
      expect(r).toEqual({ outcome: 'done', display: `gio trash -- ${HOME}/proj/node_modules` })
      expect(calls.find((c) => c.prog === 'gio')?.args).toEqual([
        'trash',
        '--',
        `${HOME}/proj/node_modules`,
      ])
    })

    it('gio missing: required glib2', async () => {
      delete programs.gio
      const r = await trash(`${HOME}/x`)
      expect(r).toMatchObject({ outcome: 'missing', missing: { program: 'gio', pkg: 'glib2' } })
    })
  })

  describe('reclaimable', () => {
    beforeEach(() => {
      existing.add('/usr/bin/pnpm')
      existing.add('/usr/bin/journalctl')
      programs.pnpm = (a) =>
        a.join(' ') === 'store path' ? { stdout: `${HOME}/.pnpm-store/v10\n` } : {}
      programs.du = (a) => ({
        stdout: a
          .slice(a.indexOf('--') + 1)
          .map((p) => `${p.includes('pnpm') ? 5e9 : 0}\t${p}\0`)
          .join(''),
      })
      programs.find = () => ({ stdout: '' })
      programs.journalctl = () => ({
        stdout: 'Archived and active journals take up 1.0G in the file system.\n',
      })
    })

    async function probed(): Promise<CandidatesReply> {
      let r: CandidatesReply = await handlers.candidates({})
      for (let i = 0; i < 20 && r.running; i++) {
        await flush()
        r = await handlers.candidates({})
      }
      return r
    }

    it('probes every candidate in the background and totals what can be freed', async () => {
      const r = await probed()
      expect(r.running).toBe(false)
      const ids = r.candidates.map((c) => c.id)
      expect(ids).toContain('pnpm-store')
      expect(ids).toContain('journal')
      expect(r.totalBytes).toBe(5e9 + 1024 ** 3)
      // Each probe command ran under its own time limit.
      for (const c of calls) expect(c.secs).toBeGreaterThan(0)
      // Cached for an instant first view next time.
      expect(storage['candidates.json']).toBeDefined()
    })

    it('cleanup runs the candidate’s own command and nothing else', async () => {
      await probed()
      const r = await handlers.cleanup({ id: 'pnpm-store' })
      expect(r).toMatchObject({ outcome: 'done', display: 'pnpm store prune' })
      expect(calls.some((c) => c.prog === 'pnpm' && c.args.join(' ') === 'store prune')).toBe(true)
    })

    it('elevated clean-ups go through pkexec; a dismissed prompt is "cancelled"', async () => {
      await probed()
      programs['/usr/bin/pkexec'] = () => ({ code: 126 })
      const r = await handlers.cleanup({ id: 'journal' })
      expect(r).toMatchObject({
        outcome: 'cancelled',
        display: 'pkexec journalctl --vacuum-time=2weeks',
      })
      const c = calls.find((x) => x.prog === '/usr/bin/pkexec')!
      expect(c.args).toEqual(['journalctl', '--vacuum-time=2weeks'])
    })

    it('elevated clean-ups run through core.elevate, not pkexec via the shell', async () => {
      await probed()
      programs['/usr/bin/pkexec'] = () => ({ code: 0 })
      await handlers.cleanup({ id: 'journal' })
      expect(core.elevate.run).toHaveBeenCalledWith(
        expect.objectContaining({ cmd: 'journalctl', args: ['--vacuum-time=2weeks'] })
      )
      const viaShell = vi
        .mocked(core.shell.exec)
        .mock.calls.some((c: unknown[]) => (c[1] as string[]).includes('/usr/bin/pkexec'))
      expect(viaShell).toBe(false)
      expect(manifest.permissions).toContain('elevate')
    })

    it('an unknown candidate is "gone"; a payload cannot smuggle a command', async () => {
      await probed()
      expect(await handlers.cleanup({ id: 'nope' })).toMatchObject({ outcome: 'gone' })
      const before = calls.length
      expect(
        await handlers.cleanup({ id: 'pnpm-store', cmd: 'rm', args: ['-rf', '/'] })
      ).toMatchObject({
        outcome: 'done',
      })
      expect(calls.slice(before).every((c) => c.prog !== 'rm')).toBe(true)
    })
  })

  describe('diagSummary', () => {
    it('reports the fullest local partition, without probing for cleanup', async () => {
      programs.df = () => ({
        stdout: `Filesystem Type 1B-blocks Used Avail Mounted on
/dev/sda2 ext4 100000000000 91000000000 9000000000 /home
/dev/sda1 ext4 100000000000 50000000000 50000000000 /
`,
      })
      const s = await handlers.diagSummary({})
      expect(s).toMatchObject({
        toolId: 'com.nuxy.disk-usage',
        title: 'hub.title',
        headline: 'hub.headline {"mount":"/home","pct":91,"free":"9 GB"}',
        score: null,
        grade: 'average',
        running: false,
        finishedAt: now,
      })
      expect(calls.map((c) => c.prog)).toEqual(['df'])
      expect(calls[0].args).toContain('-l')
    })
  })

  describe('glance and omnibar', () => {
    const LOW_DF = `Filesystem Type 1B-blocks Used Avail Mounted on
/dev/sda2 ext4 100000000000 97000000000 3000000000 /home
/dev/sda1 ext4 100000000000 50000000000 50000000000 /
`

    it('one df call; nothing when every mount has room', async () => {
      programs.df = () => ({
        stdout: `Filesystem Type 1B-blocks Used Avail Mounted on
/dev/sda2 ext4 100000000000 80000000000 15000000000 /home
/dev/sda1 ext4 100000000000 50000000000 45000000000 /
`,
      })
      const r = await handlers.eval({ text: '', glance: true })
      expect(r.items).toEqual([])
      expect(calls.map((c) => c.prog)).toEqual(['df'])
      expect(calls[0].args).toContain('-l')
    })

    it('counts fullness as df does: root-reserved blocks are not free space', async () => {
      // 93.5 % of the size is used, but 98.5 % of what the user can fill (df: 99 %).
      const r = await handlers.eval({ text: '', glance: true })
      expect(r.items.map((i: { title: string }) => i.title)).toEqual([
        'glance.low {"mount":"/home","pct":99}',
      ])
    })

    it('a mount past the threshold shows once per mount per day', async () => {
      programs.df = () => ({ stdout: LOW_DF })
      const first = await handlers.eval({ text: '', glance: true })
      expect(first.items).toHaveLength(1)
      expect(first.items[0].title).toContain('/home')
      // The same window opening (a few seconds later) still shows it.
      now += 5000
      expect((await handlers.eval({ text: '', glance: true })).items).toHaveLength(1)
      // Later that day: quiet.
      now += 3 * 3600_000
      expect((await handlers.eval({ text: '', glance: true })).items).toEqual([])
      // The next day: again.
      now += 24 * 3600_000
      expect((await handlers.eval({ text: '', glance: true })).items).toHaveLength(1)
    })

    it('the warning can be turned off', async () => {
      programs.df = () => ({ stdout: LOW_DF })
      settings.lowSpaceWarning = false
      expect((await handlers.eval({ text: '', glance: true })).items).toEqual([])
      expect(calls).toEqual([])
    })

    it('offers the tool for its keywords', async () => {
      for (const q of ['disk', 'space', 'du', 'storage', 'disk alanı', 'yer']) {
        const r = await handlers.eval({ text: q })
        expect(r.items[0]?.execute, q).toEqual({ channel: 'open', payload: {} })
      }
      expect((await handlers.eval({ text: 'banana' })).items).toEqual([])
    })
  })
})
