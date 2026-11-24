// cspell:words cacache modcache paccache nocolor coredump
import { describe, it, expect } from 'vitest'
import { CANDIDATES, candidateById } from '../utils/candidates/index.ts'
import { staleDirs } from '../utils/projects.ts'
import type { PlanContext } from '../utils/candidates/types.ts'
import { DAY, HOME, NOW, dir, fakeCtx, file } from './candidate-ctx.ts'
import {
  DOCKER_DF,
  FLATPAK_APPS,
  FLATPAK_RUNTIMES,
  JOURNAL_USAGE,
  PACCACHE_DRY,
  SNAPPER_LIST,
} from './fixtures.ts'

const planCtx: PlanContext = { home: HOME, pkexec: '/usr/bin/pkexec' }
const noPkexec: PlanContext = { home: HOME, pkexec: null }
const get = (id: string) => {
  const c = candidateById(id)
  if (!c) throw new Error(`no candidate ${id}`)
  return c
}
const secs = (t: number) => (t / 1000).toFixed(1)
const nul = (r: string[]) => r.map((x) => `${x}\0`).join('')

describe('registry', () => {
  it('has unique ids and a time limit of at most 30 s per probe', () => {
    const ids = CANDIDATES.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const c of CANDIDATES) {
      expect(c.limitSecs).toBeGreaterThan(0)
      expect(c.limitSecs).toBeLessThanOrEqual(30)
    }
  })
})

describe('trash', () => {
  const T = `${HOME}/.local/share/Trash`

  it('probes the trash size and item count; plan is gio trash --empty', async () => {
    const { ctx } = fakeCtx({
      sizes: { [T]: 6e9 },
      dirs: { [`${T}/files`]: [file('a'), dir('b')] },
    })
    const p = await get('trash').probe(ctx)
    expect(p).toMatchObject({ bytes: 6e9, detail: { count: 2 } })
    expect(get('trash').plan(p!, planCtx)).toEqual({
      kind: 'command',
      cmd: 'gio',
      args: ['trash', '--empty'],
      elevated: false,
      limitSecs: 120,
      display: 'gio trash --empty',
    })
  })

  it('an empty trash is not a candidate', async () => {
    const { ctx } = fakeCtx({ sizes: { [T]: 0 } })
    expect(await get('trash').probe(ctx)).toBeNull()
  })
})

describe('user caches', () => {
  it('sizes each app cache, skips caches that have their own candidate and tiny ones', async () => {
    const C = `${HOME}/.cache`
    const { ctx } = fakeCtx({
      dirs: {
        [C]: [
          dir('mozilla'),
          dir('pip'),
          dir('yarn'),
          dir('thumbnails'),
          dir('tiny'),
          file('x.log'),
          dir('nuxy'),
        ],
      },
      sizes: {
        [`${C}/mozilla`]: 900e6,
        [`${C}/thumbnails`]: 300e6,
        [`${C}/tiny`]: 1000,
        [`${C}/pip`]: 5e9,
        [`${C}/yarn`]: 5e9,
        [`${C}/x.log`]: 50e6,
      },
    })
    const p = await get('user-caches').probe(ctx)
    expect(p?.items?.map((i) => i.label)).toEqual(['mozilla', 'thumbnails'])
    expect(p?.bytes).toBe(1200e6)
    expect(ctx.sizes).toHaveBeenCalledWith([`${C}/mozilla`, `${C}/thumbnails`, `${C}/tiny`])
    const all = get('user-caches').plan(p!, planCtx)
    expect(all).toMatchObject({ kind: 'trash', paths: [`${C}/mozilla`, `${C}/thumbnails`] })
    const one = get('user-caches').plan(p!, planCtx, [`${C}/thumbnails`])
    expect(one).toEqual({
      kind: 'trash',
      paths: [`${C}/thumbnails`],
      display: `gio trash -- ${C}/thumbnails`,
    })
    expect(get('user-caches').perItem).toBe(true)
  })

  it('unknown item ids give no plan', async () => {
    const C = `${HOME}/.cache`
    const { ctx } = fakeCtx({ dirs: { [C]: [dir('a')] }, sizes: { [`${C}/a`]: 5e6 } })
    const p = await get('user-caches').probe(ctx)
    expect(get('user-caches').plan(p!, planCtx, ['/etc'])).toBeNull()
  })
})

describe('staleDirs', () => {
  const cutoff = NOW - 30 * DAY
  it('judges a project by its sources, not by node_modules', () => {
    const dirs = [`${HOME}/old/node_modules`, `${HOME}/new/node_modules`]
    const mtimes = [
      { path: `${HOME}/old/src/index.ts`, mtimeMs: NOW - 200 * DAY },
      { path: `${HOME}/old/package.json`, mtimeMs: NOW - 100 * DAY },
      { path: `${HOME}/new/src/a.ts`, mtimeMs: NOW - DAY },
    ]
    const r = staleDirs(dirs, mtimes, cutoff)
    expect(r).toEqual([
      { path: `${HOME}/old/node_modules`, project: `${HOME}/old`, newestMs: NOW - 100 * DAY },
    ])
  })

  it('a workspace package of an active monorepo is not stale', () => {
    const dirs = [`${HOME}/mono/node_modules`, `${HOME}/mono/packages/a/node_modules`]
    const mtimes = [
      { path: `${HOME}/mono/packages/a/index.ts`, mtimeMs: NOW - 300 * DAY },
      { path: `${HOME}/mono/README.md`, mtimeMs: NOW - DAY },
    ]
    expect(staleDirs(dirs, mtimes, cutoff)).toEqual([])
  })

  it('a project with no source files at all counts as stale', () => {
    const r = staleDirs([`${HOME}/empty/node_modules`], [], cutoff)
    expect(r[0]).toMatchObject({ project: `${HOME}/empty`, newestMs: null })
  })
})

describe('node_modules and target', () => {
  function world() {
    return fakeCtx({
      programs: {
        find: (args) => {
          if (args.includes('-prune') && args[0] === HOME) {
            return {
              stdout: nul([
                `${HOME}/old/node_modules`,
                `${HOME}/new/node_modules`,
                `${HOME}/rs/target`,
                `${HOME}/java/target`,
              ]),
            }
          }
          return {
            stdout: nul([
              `${secs(NOW - 100 * DAY)}\t${HOME}/old/package.json`,
              `${secs(NOW - DAY)}\t${HOME}/new/src/a.ts`,
              `${secs(NOW - 60 * DAY)}\t${HOME}/rs/src/main.rs`,
              `${secs(NOW - 60 * DAY)}\t${HOME}/java/pom.xml`,
            ]),
          }
        },
      },
      sizes: {
        [`${HOME}/old/node_modules`]: 700e6,
        [`${HOME}/rs/target`]: 3e9,
        [`${HOME}/rs/Cargo.toml`]: 100,
      },
    })
  }

  it('finds node_modules under $HOME, skipping hidden folders, under a time limit', async () => {
    const { ctx, calls } = world()
    const p = await get('node-modules').probe(ctx)
    const scan = calls.find((c) => c.cmd === 'find' && c.args[0] === HOME)!
    expect(scan.args).toEqual([
      HOME,
      '-xdev',
      '-maxdepth',
      '8',
      '-name',
      '.*',
      '-prune',
      '-o',
      '-type',
      'd',
      '(',
      '-name',
      'node_modules',
      '-o',
      '-name',
      'target',
      ')',
      '-prune',
      '-print0',
    ])
    expect(scan.secs).toBeLessThanOrEqual(30)
    expect(p?.items).toEqual([
      {
        id: `${HOME}/old/node_modules`,
        label: '~/old',
        path: `${HOME}/old/node_modules`,
        bytes: 700e6,
        mtimeMs: NOW - 100 * DAY,
      },
    ])
    expect(get('node-modules').plan(p!, planCtx)).toEqual({
      kind: 'trash',
      paths: [`${HOME}/old/node_modules`],
      display: `gio trash -- ${HOME}/old/node_modules`,
    })
  })

  it('rust target/ only next to a Cargo.toml', async () => {
    const { ctx } = world()
    const p = await get('rust-target').probe(ctx)
    expect(p?.items?.map((i) => i.path)).toEqual([`${HOME}/rs/target`])
    expect(p?.bytes).toBe(3e9)
  })

  it('shares one project scan between the two candidates', async () => {
    const { ctx, calls } = world()
    await Promise.all([get('node-modules').probe(ctx), get('rust-target').probe(ctx)])
    expect(calls.filter((c) => c.cmd === 'find' && c.args[0] === HOME)).toHaveLength(1)
  })

  it('a find that times out yields no candidate instead of a crash', async () => {
    const { ctx } = fakeCtx({ programs: { find: () => ({ code: 124 }) } })
    expect(await get('node-modules').probe(ctx)).toBeNull()
  })
})

describe('tool caches with their own command', () => {
  it('pnpm store: size of `pnpm store path`, plan pnpm store prune', async () => {
    const S = `${HOME}/.local/share/pnpm/store/v10`
    const { ctx } = fakeCtx({
      programs: { pnpm: (a) => (a.join(' ') === 'store path' ? { stdout: `${S}\n` } : {}) },
      sizes: { [S]: 8e9 },
    })
    const p = await get('pnpm-store').probe(ctx)
    expect(p?.bytes).toBe(8e9)
    expect(get('pnpm-store').plan(p!, planCtx)).toMatchObject({
      kind: 'command',
      cmd: 'pnpm',
      args: ['store', 'prune'],
      elevated: false,
      display: 'pnpm store prune',
    })
  })

  it('no pnpm on PATH: no candidate', async () => {
    const { ctx } = fakeCtx()
    expect(await get('pnpm-store').probe(ctx)).toBeNull()
  })

  it.each([
    ['npm-cache', 'npm', `${HOME}/.npm/_cacache`, 'npm cache clean --force'],
    ['yarn-cache', 'yarn', `${HOME}/.cache/yarn`, 'yarn cache clean'],
    ['bun-cache', 'bun', `${HOME}/.bun/install/cache`, 'bun pm cache rm'],
    ['go-modcache', 'go', `${HOME}/go/pkg/mod`, 'go clean -modcache'],
    ['pip-cache', 'pip', `${HOME}/.cache/pip`, 'pip cache purge'],
  ])('%s: sized folder and the tool’s own command', async (id, prog, path, display) => {
    const { ctx } = fakeCtx({ programs: { [prog]: () => ({}) }, sizes: { [path]: 2e9 } })
    const p = await get(id).probe(ctx)
    expect(p?.bytes).toBe(2e9)
    const plan = get(id).plan(p!, planCtx)
    expect(plan).toMatchObject({ kind: 'command', elevated: false, display })
    // The tool missing (but its folder present) still shows the folder, with "required".
    const { ctx: bare } = fakeCtx({ sizes: { [path]: 2e9 } })
    const q = await get(id).probe(bare)
    expect(q?.missing?.program).toBe(prog)
    expect(get(id).plan(q!, planCtx)).toBeNull()
  })

  it.each([
    ['cargo-registry', `${HOME}/.cargo/registry`],
    ['gradle-cache', `${HOME}/.gradle/caches`],
  ])('%s: no clean command, so the trash', async (id, path) => {
    const { ctx } = fakeCtx({ sizes: { [path]: 1e9 } })
    const p = await get(id).probe(ctx)
    expect(get(id).plan(p!, planCtx)).toEqual({
      kind: 'trash',
      paths: [path],
      display: `gio trash -- ${path}`,
    })
  })

  it('a missing or empty folder is not a candidate', async () => {
    const { ctx } = fakeCtx({
      programs: { npm: () => ({}) },
      sizes: { [`${HOME}/.npm/_cacache`]: 0 },
    })
    expect(await get('npm-cache').probe(ctx)).toBeNull()
  })
})

describe('old downloads', () => {
  it('lists top-level entries older than the setting, per item', async () => {
    const D = `${HOME}/Downloads`
    const { ctx, calls } = fakeCtx({
      dirs: { [D]: [] },
      programs: {
        find: () => ({
          stdout: nul([
            `${secs(NOW - 200 * DAY)}\t${D}/old.iso`,
            `${secs(NOW - 95 * DAY)}\t${D}/folder`,
          ]),
        }),
      },
      sizes: { [`${D}/old.iso`]: 4e9, [`${D}/folder`]: 1e6 },
    })
    const p = await get('old-downloads').probe(ctx)
    const f = calls.find((c) => c.cmd === 'find')!
    expect(f.args).toEqual([
      D,
      '-mindepth',
      '1',
      '-maxdepth',
      '1',
      '-mtime',
      '+90',
      '-printf',
      '%T@\\t%p\\0',
    ])
    expect(p?.items?.map((i) => [i.label, i.bytes])).toEqual([
      ['old.iso', 4e9],
      ['folder', 1e6],
    ])
    expect(get('old-downloads').perItem).toBe(true)
    expect(get('old-downloads').plan(p!, planCtx, [`${D}/old.iso`])).toMatchObject({
      kind: 'trash',
      paths: [`${D}/old.iso`],
    })
  })
})

describe('system candidates (pkexec)', () => {
  it('journal: disk usage, vacuum through pkexec', async () => {
    const { ctx } = fakeCtx({ programs: { journalctl: () => ({ stdout: JOURNAL_USAGE }) } })
    const p = await get('journal').probe(ctx)
    expect(p?.bytes).toBe(Math.round(48.2 * 1024 ** 2))
    expect(get('journal').plan(p!, planCtx)).toEqual({
      kind: 'command',
      cmd: 'journalctl',
      args: ['--vacuum-time=2weeks'],
      elevated: true,
      limitSecs: 120,
      display: 'pkexec journalctl --vacuum-time=2weeks',
    })
    expect(get('journal').plan(p!, noPkexec)).toBeNull()
  })

  it('coredumps: size of the coredump folder, removal through pkexec', async () => {
    const C = '/var/lib/systemd/coredump'
    const { ctx } = fakeCtx({
      sizes: { [C]: 2e9 },
      dirs: { [C]: [file('core.a.zst'), file('core.b.zst')] },
    })
    const p = await get('coredumps').probe(ctx)
    expect(p).toMatchObject({ bytes: 2e9, detail: { count: 2 } })
    expect(get('coredumps').plan(p!, planCtx)).toMatchObject({
      cmd: 'find',
      args: [C, '-mindepth', '1', '-maxdepth', '1', '-type', 'f', '-name', 'core.*', '-delete'],
      elevated: true,
    })
  })

  it('pacman cache: paccache dry run, then paccache -rk1 through pkexec', async () => {
    const { ctx } = fakeCtx({
      programs: { paccache: (a) => (a.includes('-dk1') ? { stdout: PACCACHE_DRY } : {}) },
    })
    const p = await get('package-cache').probe(ctx)
    expect(p).toMatchObject({
      bytes: Math.round(5.68 * 1024 ** 3),
      detail: { count: 1079, manager: 'pacman' },
    })
    expect(get('package-cache').plan(p!, planCtx)).toMatchObject({
      cmd: 'paccache',
      args: ['-rk1'],
      elevated: true,
      display: 'pkexec paccache -rk1',
    })
  })

  it('pacman without paccache: required pacman-contrib', async () => {
    const { ctx } = fakeCtx({
      programs: { pacman: () => ({}) },
      sizes: { '/var/cache/pacman/pkg': 3e9 },
    })
    const p = await get('package-cache').probe(ctx)
    expect(p?.missing).toEqual({ program: 'paccache', pkg: 'pacman-contrib' })
    expect(get('package-cache').plan(p!, planCtx)).toBeNull()
  })

  it('apt cache: apt-get clean through pkexec', async () => {
    const { ctx } = fakeCtx({
      programs: { 'apt-get': () => ({}) },
      sizes: { '/var/cache/apt/archives': 1e9 },
    })
    const p = await get('package-cache').probe(ctx)
    expect(get('package-cache').plan(p!, planCtx)).toMatchObject({
      display: 'pkexec apt-get clean',
    })
  })
})

describe('docker', () => {
  it('prune estimate from docker system df; -a is the separate, stronger plan', async () => {
    const { ctx } = fakeCtx({ programs: { docker: () => ({ stdout: DOCKER_DF }) } })
    const p = await get('docker').probe(ctx)
    expect(p?.bytes).toBe(1_234_000_000)
    expect(p?.detail).toMatchObject({ allBytes: 3_532_000_000 + 1_234_000_000 })
    expect(get('docker').plan(p!, planCtx)).toMatchObject({
      cmd: 'docker',
      args: ['system', 'prune', '-f'],
      elevated: false,
      display: 'docker system prune -f',
    })
    expect(get('docker').altPlan!(p!, planCtx)).toMatchObject({
      args: ['system', 'prune', '-a', '-f'],
      display: 'docker system prune -a -f',
    })
  })

  it('a daemon that refuses the user shows an error, not a crash', async () => {
    const { ctx } = fakeCtx({
      programs: {
        docker: () => ({
          code: 1,
          stderr: 'permission denied while trying to connect to the Docker daemon socket',
        }),
      },
    })
    const p = await get('docker').probe(ctx)
    expect(p).toMatchObject({ bytes: 0, error: 'permission' })
    expect(get('docker').plan(p!, planCtx)).toBeNull()
  })

  it('no docker daemon running: no candidate', async () => {
    const { ctx } = fakeCtx({
      programs: { docker: () => ({ code: 1, stderr: 'Cannot connect to the Docker daemon' }) },
    })
    expect(await get('docker').probe(ctx)).toBeNull()
  })
})

describe('flatpak', () => {
  it('estimates runtimes no app uses; flatpak itself decides', async () => {
    const { ctx, calls } = fakeCtx({
      programs: {
        flatpak: (a) =>
          a.includes('--runtime') ? { stdout: FLATPAK_RUNTIMES } : { stdout: FLATPAK_APPS },
      },
    })
    const p = await get('flatpak').probe(ctx)
    expect(calls[0]).toMatchObject({
      cmd: 'env',
      args: ['LC_ALL=C', 'flatpak', 'list', '--runtime', '--columns=ref,size'],
    })
    expect(p?.items?.map((i) => i.label)).toEqual(['org.freedesktop.Platform/x86_64/24.08'])
    expect(p?.bytes).toBe(650_500_000)
    expect(get('flatpak').plan(p!, planCtx)).toMatchObject({
      args: ['uninstall', '--unused', '-y'],
      display: 'flatpak uninstall --unused -y',
      elevated: false,
    })
  })
})

describe('snapshots', () => {
  it('snapper: counted and shown with instructions, never run', async () => {
    const { ctx } = fakeCtx({ programs: { snapper: () => ({ stdout: SNAPPER_LIST }) } })
    const p = await get('snapshots').probe(ctx)
    expect(p).toMatchObject({ bytes: 0, detail: { count: 3, tool: 'snapper' } })
    expect(get('snapshots').plan(p!, planCtx)?.kind).toBe('info')
  })

  it('no snapshot tool: no candidate', async () => {
    const { ctx } = fakeCtx()
    expect(await get('snapshots').probe(ctx)).toBeNull()
  })
})
