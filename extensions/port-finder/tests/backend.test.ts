// cspell:words immich ollama
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createPortFinder, type PortFinderEnv } from '../backend.ts'
import manifest from '../manifest.json'
import type { ListResult, StopResult } from '../types.ts'
import { CMDLINES, DOCKER_PS, PASSWD, PS_OUTPUT, SS_ESTABLISHED, SS_OUTPUT } from './fixtures.ts'

type ExecResult = { stdout: string; stderr?: string; code: number }
type Handler = (args: string[]) => ExecResult | Promise<ExecResult>

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let ss: string
let ps: string
let programs: Record<string, Handler>
let calls: Array<{ prog: string; args: string[]; secs: number }>
let settings: Record<string, unknown>
let alive: Set<number>

const ENV: PortFinderEnv = { selfPid: 5000, selfUid: 1000 }

function removeSocket(port: number): void {
  ss = ss
    .split('\n')
    .filter((l) => !new RegExp(`:${port}\\s`).test(l))
    .join('\n')
}

function setup(): void {
  ss = SS_OUTPUT
  ps = PS_OUTPUT
  calls = []
  settings = {}
  alive = new Set(PS_OUTPUT.split('\n').map((l) => Number(l.trim().split(/\s+/)[0])))
  programs = {
    ss: (args) => ({ stdout: args.includes('established') ? SS_ESTABLISHED : ss, code: 0 }),
    ps: () => ({ stdout: ps, code: 0 }),
    docker: (args) => (args[0] === 'ps' ? { stdout: DOCKER_PS, code: 0 } : { stdout: '', code: 0 }),
    readlink: (args) =>
      args[0] === '/proc/9120/cwd'
        ? { stdout: '/home/user/app\n', code: 0 }
        : { stdout: '', code: 1 },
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
    shell: {
      open: vi.fn(async () => {}),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , secs, prog, ...rest] = args
        calls.push({ prog, args: rest, secs: Number(secs) })
        const h = programs[prog]
        if (!h)
          return {
            stdout: '',
            stderr: `timeout: failed to run command '${prog}': No such file or directory`,
            code: 127,
          }
        return h(rest)
      }),
    },
    fs: {
      fileExists: vi.fn(async (p: string) => p === '/usr/bin/pkexec'),
      readFile: vi.fn(async (p: string) => {
        if (p === '/etc/passwd') return PASSWD
        const cmd = /^\/proc\/(\d+)\/cmdline$/.exec(p)
        if (cmd) {
          const raw = CMDLINES[Number(cmd[1])]
          if (raw === undefined) throw new Error('ENOENT')
          return raw
        }
        const stat = /^\/proc\/(\d+)\/stat$/.exec(p)
        if (stat) {
          if (!alive.has(Number(stat[1]))) throw new Error('ENOENT')
          return `${stat[1]} (x) S 1 1 1 0`
        }
        throw new Error(`ENOENT ${p}`)
      }),
    },
    settings: { read: vi.fn(async (k: string) => settings[k] ?? null) },
  }))
  createPortFinder(core, ENV)
}

const list = (query = ''): Promise<ListResult> => handlers.list({ query })
const stop = (key: string, extra: Record<string, unknown> = {}): Promise<StopResult> =>
  handlers.stop({ key, ...extra })
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('port-finder backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setup()
  })
  afterEach(() => vi.useRealTimers())

  it('registers a tool and a provider; public channels match the manifest', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'port-finder' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'port-finder' })
    expect([...publicChannels].sort()).toEqual([...manifest.ipc.public].sort())
  })

  it('every command runs under timeout with its own limit', async () => {
    await list()
    expect(calls.map((c) => c.prog)).toEqual(expect.arrayContaining(['ss', 'ps', 'docker']))
    expect(calls.every((c) => c.secs > 0 && c.secs <= 10)).toBe(true)
    expect(calls.find((c) => c.prog === 'ss')?.args).toEqual(['-Htulnpe'])
  })

  it('lists TCP rows by default, filters by query, and reports settings', async () => {
    const all = await list()
    expect(all.filter).toEqual({ type: 'all', proto: null })
    expect(all.rows.some((r) => r.sockets.some((s) => s.proto === 'udp'))).toBe(false)
    expect(all.refreshMs).toBe(2000)
    expect(all.missing).toEqual([])
    const vite = await list(':5173')
    expect(vite.rows.map((r) => r.key)).toEqual(['pid:9120'])
    expect(vite.rows[0].stop?.display).toBe('kill -TERM -- -9100')
    expect(vite.rows[0].process?.chain.map((c) => c.name)).toContain('pnpm')
  })

  it('honours showUdp, groupByProcess and refreshMs settings', async () => {
    settings = { showUdp: true, groupByProcess: false, refreshMs: '5000' }
    const r = await list()
    expect(r.rows.some((x) => x.sockets.some((s) => s.proto === 'udp'))).toBe(true)
    expect(r.rows.every((x) => x.sockets.length === 1)).toBe(true)
    expect(r.refreshMs).toBe(5000)
  })

  it('docker ps runs only when a docker socket exists', async () => {
    ss =
      'tcp LISTEN 0 5 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=9120,fd=1)) uid:1000 ino:1 sk:1 <->'
    await list()
    expect(calls.some((c) => c.prog === 'docker')).toBe(false)
  })

  it('free: the next free TCP port', async () => {
    ss = [
      'tcp LISTEN 0 5 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=9120,fd=1))',
      'tcp LISTEN 0 5 127.0.0.1:3001 0.0.0.0:* users:(("node",pid=9120,fd=2))',
    ].join('\n')
    const r = await list('free')
    expect(r.rows).toEqual([])
    expect(r.free).toEqual({ from: 3000, port: 3002, taken: [3000, 3001] })
  })

  it('a missing program is reported, never thrown', async () => {
    delete programs.ss
    const r = await list()
    expect(r.rows).toEqual([])
    expect(r.missing).toEqual([{ program: 'ss', pkg: 'iproute2' }])
  })

  it('a missing docker leaves docker sockets without a container', async () => {
    delete programs.docker
    const r = await list(':2283')
    expect(r.rows[0]).toMatchObject({ container: null, stop: null, blocked: 'runtime' })
  })

  it('details: working directory and established connections', async () => {
    expect(await handlers.details({ pid: 9120, ports: [5173] })).toEqual({
      pid: 9120,
      cwd: '/home/user/app',
      connections: 3,
    })
    expect(await handlers.details({ pid: 1, ports: [] })).toMatchObject({ cwd: null })
  })

  it('openPort opens http://localhost:<port>, valid ports only', async () => {
    await handlers.openPort({ port: 5173 })
    expect(core.shell.open).toHaveBeenCalledWith('http://localhost:5173')
    expect(await handlers.openPort({ port: 'x; rm -rf' })).toEqual({ ok: false })
    expect(core.shell.open).toHaveBeenCalledTimes(1)
  })

  it('openDir opens the working directory', async () => {
    await handlers.openDir({ pid: 9120 })
    expect(core.shell.open).toHaveBeenCalledWith('/home/user/app')
  })

  describe('stop', () => {
    it('SIGTERM to the pnpm group; process gone and port free → stopped', async () => {
      programs.kill = (args) => {
        expect(args).toEqual(['-TERM', '--', '-9100'])
        for (const pid of [9100, 9110, 9120]) alive.delete(pid)
        removeSocket(5173)
        return { stdout: '', code: 0 }
      }
      const p = stop('pid:9120')
      await vi.advanceTimersByTimeAsync(500)
      expect(await p).toEqual({ outcome: 'stopped', display: 'kill -TERM -- -9100' })
    })

    it('still alive after the grace period → still-running (offer SIGKILL)', async () => {
      settings = { stopGracePeriod: '3000' }
      programs.kill = () => ({ stdout: '', code: 0 })
      const p = stop('pid:9200')
      await vi.advanceTimersByTimeAsync(3500)
      expect(await p).toMatchObject({ outcome: 'still-running' })
    })

    it('force sends SIGKILL', async () => {
      programs.kill = (args) => {
        alive.delete(9200)
        removeSocket(8000)
        return { stdout: '', code: args[0] === '-KILL' ? 0 : 1 }
      }
      const p = stop('pid:9200', { force: true })
      await vi.advanceTimersByTimeAsync(500)
      expect(await p).toEqual({ outcome: 'stopped', display: 'kill -KILL -- -9200' })
    })

    it('EPERM → permission; elevate retries through pkexec', async () => {
      programs.kill = () => ({
        stdout: '',
        stderr: 'kill: (9200): Operation not permitted',
        code: 1,
      })
      const p = stop('pid:9200')
      await flush()
      expect(await p).toMatchObject({ outcome: 'permission' })
      programs['/usr/bin/pkexec'] = (args) => {
        expect(args).toEqual(['kill', '-TERM', '9200'])
        alive.delete(9200)
        removeSocket(8000)
        return { stdout: '', code: 0 }
      }
      const q = stop('pid:9200', { elevate: true })
      await vi.advanceTimersByTimeAsync(500)
      expect(await q).toEqual({ outcome: 'stopped', display: 'pkexec kill -TERM 9200' })
      expect(calls.find((c) => c.prog === '/usr/bin/pkexec')?.secs).toBeGreaterThanOrEqual(60)
    })

    it('process already gone → gone', async () => {
      programs.kill = () => ({ stdout: '', stderr: 'kill: (9200): No such process', code: 1 })
      const p = stop('pid:9200')
      await flush()
      expect(await p).toMatchObject({ outcome: 'gone' })
      expect(await stop('pid:424242')).toEqual({ outcome: 'gone' })
    })

    it('a unit that comes back names its supervisor', async () => {
      programs.systemctl = (args) => {
        expect(args).toEqual(['--user', 'stop', 'sunshine.service'])
        return { stdout: '', code: 0 }
      }
      const p = stop('pid:1225')
      await vi.advanceTimersByTimeAsync(500)
      expect(await p).toEqual({
        outcome: 'still-listening',
        display: 'systemctl --user stop sunshine.service',
        by: 'sunshine.service',
      })
    })

    it('a restarted plain process names its parent as the supervisor', async () => {
      programs.kill = () => {
        alive.delete(9200)
        ss = ss.replace('pid=9200', 'pid=1785')
        return { stdout: '', code: 0 }
      }
      const p = stop('pid:9200')
      await vi.advanceTimersByTimeAsync(500)
      expect(await p).toMatchObject({ outcome: 'still-listening', by: 'systemd' })
    })

    it('containers stop through docker', async () => {
      programs.docker = (args) => {
        if (args[0] === 'ps') return { stdout: DOCKER_PS, code: 0 }
        expect(args).toEqual(['stop', 'immich_server'])
        removeSocket(2283)
        return { stdout: '', code: 0 }
      }
      const p = stop('container:d8d0db11e824')
      await vi.advanceTimersByTimeAsync(500)
      expect(await p).toEqual({ outcome: 'stopped', display: 'docker stop immich_server' })
      expect(calls.find((c) => c.prog === 'docker' && c.args[0] === 'stop')?.secs).toBeGreaterThan(
        10
      )
    })

    it('elevated stops go through core.elevate (an admin session skips the password)', async () => {
      programs['/usr/bin/pkexec'] = () => ({ stdout: '', code: 0 })
      const p = stop('pid:5600')
      await vi.advanceTimersByTimeAsync(500)
      await p
      expect(core.elevate.run).toHaveBeenCalledWith(
        expect.objectContaining({ cmd: expect.any(String), timeoutSecs: expect.any(Number) })
      )
      const viaShell = vi
        .mocked(core.shell.exec)
        .mock.calls.some((c: unknown[]) => (c[1] as string[]).includes('/usr/bin/pkexec'))
      expect(viaShell).toBe(false)
      expect(manifest.permissions).toContain('elevate')
    })

    it('system service through pkexec; a dismissed password prompt is cancelled', async () => {
      programs['/usr/bin/pkexec'] = () => ({ stdout: '', code: 126 })
      const p = stop('pid:5600')
      await flush()
      expect(await p).toMatchObject({ outcome: 'cancelled' })
    })

    it('protected and unknown owners are blocked without running anything', async () => {
      ss +=
        '\ntcp LISTEN 0 5 127.0.0.1:7777 0.0.0.0:* users:(("gnome-shell",pid=1374,fd=9)) uid:1000 ino:1 sk:1 <->'
      expect(await stop('pid:1374')).toEqual({ outcome: 'blocked', reason: 'session' })
      expect(calls.some((c) => c.prog === 'kill')).toBe(false)
    })

    it('a missing program → missing', async () => {
      const p = stop('pid:9200')
      await flush()
      expect(await p).toMatchObject({ outcome: 'missing', missing: { program: 'kill' } })
    })

    it('a timeout is a failure, not a hang', async () => {
      programs.kill = () => ({ stdout: '', code: 124 })
      const p = stop('pid:9200')
      await flush()
      expect(await p).toMatchObject({ outcome: 'failed', message: 'timeout' })
    })
  })

  describe('provider', () => {
    it('answers :port with the owner', async () => {
      const r = await handlers.eval({ text: ':5173' })
      expect(r.items).toHaveLength(1)
      expect(r.items[0]).toMatchObject({
        execute: { channel: 'open', payload: { query: ':5173' } },
        openTool: 'com.nuxy.port-finder',
        toolQuery: ':5173',
      })
      expect(core.i18n.t).toHaveBeenCalledWith(
        'provider.title',
        expect.objectContaining({ port: 5173, name: 'node' })
      )
    })

    it('says when the port is free, and ignores other text', async () => {
      await handlers.eval({ text: 'port 4321' })
      expect(core.i18n.t).toHaveBeenCalledWith('provider.free', { port: 4321 })
      expect(await handlers.eval({ text: 'hello' })).toEqual({ items: [] })
      expect(await handlers.eval({ text: '5173' })).toEqual({ items: [] })
    })

    it('caches the socket list for a second', async () => {
      await handlers.eval({ text: ':5173' })
      await handlers.eval({ text: ':8000' })
      expect(calls.filter((c) => c.prog === 'ss')).toHaveLength(1)
      vi.advanceTimersByTime(1100)
      await handlers.eval({ text: ':8000' })
      expect(calls.filter((c) => c.prog === 'ss')).toHaveLength(2)
    })

    it('open only fills the query', async () => {
      expect(await handlers.open({ query: ':5173' })).toEqual({
        toolId: 'com.nuxy.port-finder',
        query: ':5173',
      })
      expect(calls.some((c) => c.prog === 'kill')).toBe(false)
    })
  })

  it('whoListens answers other extensions', async () => {
    expect(await handlers.whoListens({ port: 5173 })).toEqual({
      pid: 9120,
      name: 'node',
      kind: 'process',
    })
    expect(await handlers.whoListens({ port: 4321 })).toBeNull()
    expect(await handlers.whoListens({ port: 'x' })).toBeNull()
  })
})
