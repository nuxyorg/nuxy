// cspell:words noheader nounits yavaş
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createSystemMonitor, type MonitorEnv } from '../backend.ts'
import manifest from '../manifest.json'
import type { StopResult, View } from '../types.ts'
import { fakeFs } from './fake-fs.ts'
import { NVIDIA_SMI, PSI_CPU, PSI_MEMORY } from './fixtures.ts'

type ExecResult = { stdout: string; stderr?: string; code: number }

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let world: ReturnType<typeof fakeFs>
let programs: Record<string, (args: string[]) => ExecResult>
let calls: Array<{ prog: string; args: string[]; secs: number }>
let settings: Record<string, unknown>
let now: number

function setup(n = 3, env: Partial<MonitorEnv> = {}): void {
  world = fakeFs(n)
  calls = []
  settings = {}
  now = 1_000_000
  programs = {
    kill: () => ({ stdout: '', code: 0 }),
    systemctl: () => ({ stdout: '', code: 0 }),
    docker: () => ({ stdout: '', code: 0 }),
    'nvidia-smi': () => ({ stdout: NVIDIA_SMI, code: 0 }),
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
      readMany: world.fs.readMany,
      readDir: world.fs.readDir,
      readFile: vi.fn(async (p: string) => {
        if (p === '/etc/passwd')
          return 'root:x:0:0::/root:/bin/sh\nuser:x:1000:1000::/home/user:/bin/zsh\n'
        throw new Error('ENOENT')
      }),
      fileExists: vi.fn(async (p: string) => p === '/usr/bin/pkexec'),
      homedir: vi.fn(() => '/home/user'),
    },
    shell: {
      open: vi.fn(),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , secs, prog, ...rest] = args
        calls.push({ prog, args: rest, secs: Number(secs) })
        const h = programs[prog]
        if (!h) {
          return {
            stdout: '',
            stderr: `timeout: failed to run command '${prog}': No such file or directory`,
            code: 127,
          }
        }
        return h(rest)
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
  createSystemMonitor(core, {
    selfPid: 5000,
    selfUid: 1000,
    warmupMs: 0,
    now: () => now,
    ...env,
  })
}

const snapshot = (payload: object = {}) => handlers.snapshot(payload) as Promise<View>
const stopProcess = (payload: object) => handlers.stopProcess(payload) as Promise<StopResult>

describe('system-monitor backend', () => {
  beforeEach(() => setup())

  it('registers a tool and a provider with public eval and open', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'system-monitor' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'system-monitor' })
    expect([...publicChannels].sort()).toEqual(['eval', 'open'])
    expect(manifest.ipc.public.sort()).toEqual(['eval', 'open'])
    expect(manifest.permissions.sort()).toEqual(['elevate', 'fs', 'shell'])
  })

  describe('lifecycle', () => {
    it('starts no timer: the backend samples only when asked', () => {
      vi.useFakeTimers()
      try {
        setup()
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }
      expect(world.fs.readMany).not.toHaveBeenCalled()
      expect(world.fs.readDir).not.toHaveBeenCalled()
    })

    it('snapshot samples twice the first time, so rates are ready', async () => {
      const v = await snapshot()
      expect(v.ready).toBe(true)
      expect(v.processCount).toBe(3)
      expect(v.verdict.kind).toBe('io')
      expect(v.apps[0]).toMatchObject({ key: 'app:org.qbittorrent.qBittorrent', count: 3 })
      expect(v.meters.gpus.map((g) => g.vendor)).toEqual(['amd', 'nvidia'])
      expect(v.meters.batteries).toHaveLength(1)
      expect(v.history.cpu.length).toBeGreaterThan(0)
    })

    it('the detailedView setting picks the default view (minimal unless set)', async () => {
      expect((await snapshot()).detailedView).toBe(false)
      settings.detailedView = true
      await handlers.stop({})
      expect((await snapshot()).detailedView).toBe(true)
    })

    it('stop forgets the session; the next snapshot discovers the hardware again', async () => {
      await snapshot()
      const dirs = () =>
        vi.mocked(world.fs.readDir).mock.calls.filter(([d]) => d === '/sys/class/hwmon').length
      expect(dirs()).toBe(1)
      await snapshot()
      expect(dirs()).toBe(1)
      await handlers.stop({})
      await snapshot()
      expect(dirs()).toBe(2)
    })

    it('the glance reads loadavg, meminfo and pressure once, with no process scan or shell', async () => {
      const res = await handlers.eval({ text: '', glance: true })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].title).toMatch(/^glance\.io /)
      expect(world.requested).toEqual([
        [
          '/proc/loadavg',
          '/proc/meminfo',
          '/proc/pressure/cpu',
          '/proc/pressure/memory',
          '/proc/pressure/io',
        ],
      ])
      expect(world.fs.readDir).not.toHaveBeenCalled()
      expect(core.shell.exec).not.toHaveBeenCalled()
    })

    it('the glance shows load and memory when nothing is under pressure', async () => {
      world.files['/proc/pressure/io'] = PSI_MEMORY
      world.files['/proc/pressure/cpu'] = PSI_CPU
      const res = await handlers.eval({ glance: true })
      expect(res.items[0].title).toMatch(/^glance\.normal /)
      expect(JSON.parse(res.items[0].title.slice('glance.normal '.length))).toEqual({
        load: '2.56',
        used: '12.7',
        total: '62.0',
      })
    })

    it('the glance can be turned off', async () => {
      settings.showGlance = false
      expect((await handlers.eval({ glance: true })).items).toEqual([])
    })

    it('typing a keyword offers the tool', async () => {
      expect((await handlers.eval({ text: 'cpu' })).items[0]).toMatchObject({
        execute: { channel: 'open', payload: {} },
      })
      expect((await handlers.eval({ text: 'yavaş' })).items).toHaveLength(1)
      expect((await handlers.eval({ text: 'weather' })).items).toEqual([])
      expect(await handlers.open({})).toEqual({ toolId: 'com.nuxy.system-monitor' })
    })
  })

  describe('stopProcess', () => {
    beforeEach(async () => {
      await snapshot()
      calls = []
    })

    it('stops a process with SIGTERM to its process group, under timeout', async () => {
      const r = await stopProcess({ target: { kind: 'process', pid: 101 } })
      expect(r).toEqual({ outcome: 'stopped', display: 'kill -TERM -- -101' })
      expect(calls).toEqual([{ prog: 'kill', args: ['-TERM', '--', '-101'], secs: 5 }])
    })

    it("another user's process is stopped through core.elevate", async () => {
      setup(3, { selfUid: 2000 })
      await snapshot()
      calls = []
      programs['/usr/bin/pkexec'] = () => ({ stdout: '', code: 0 })
      const r = await stopProcess({ target: { kind: 'process', pid: 101 } })
      expect(r.outcome).toBe('stopped')
      expect(core.elevate.run).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'kill' }))
      expect(
        vi
          .mocked(core.shell.exec)
          .mock.calls.some((c: unknown[]) => (c[1] as string[]).includes('/usr/bin/pkexec'))
      ).toBe(false)
      expect(manifest.permissions).toContain('elevate')
    })

    it('force sends SIGKILL', async () => {
      await stopProcess({ target: { kind: 'process', pid: 101 }, force: true })
      expect(calls[0].args).toEqual(['-KILL', '--', '-101'])
    })

    it('stops an app scope with systemctl --user stop', async () => {
      const r = await stopProcess({
        target: { kind: 'group', key: 'app:org.qbittorrent.qBittorrent' },
      })
      expect(r.outcome).toBe('stopped')
      expect(calls[0]).toEqual({
        prog: 'systemctl',
        args: ['--user', 'stop', 'app-gnome-org.qbittorrent.qBittorrent-573799.scope'],
        secs: 30,
      })
    })

    it('refuses to force-stop a whole app scope', async () => {
      const r = await stopProcess({
        target: { kind: 'group', key: 'app:org.qbittorrent.qBittorrent' },
        force: true,
      })
      expect(r).toEqual({ outcome: 'blocked', reason: 'no-force' })
      expect(calls).toEqual([])
    })

    it('refuses protected processes and never runs anything', async () => {
      setup(3, { selfPid: 100 })
      await snapshot()
      calls = []
      expect(await stopProcess({ target: { kind: 'process', pid: 100 } })).toEqual({
        outcome: 'blocked',
        reason: 'self',
      })
      expect(
        await stopProcess({ target: { kind: 'group', key: 'app:org.qbittorrent.qBittorrent' } })
      ).toEqual({ outcome: 'blocked', reason: 'self' })
      expect(calls).toEqual([])
    })

    it('a process that is gone, or whose PID was recycled, is not signalled', async () => {
      expect(await stopProcess({ target: { kind: 'process', pid: 999 } })).toEqual({
        outcome: 'gone',
      })
      expect(await stopProcess({ target: { kind: 'process', pid: 101, startTime: 42 } })).toEqual({
        outcome: 'gone',
      })
      expect(calls).toEqual([])
    })

    it('reports a missing program and a permission error', async () => {
      delete programs.kill
      expect(await stopProcess({ target: { kind: 'process', pid: 101 } })).toMatchObject({
        outcome: 'missing',
        missing: { program: 'kill', pkg: 'procps-ng' },
      })
      programs.kill = () => ({
        stdout: '',
        stderr: 'kill: (101): Operation not permitted',
        code: 1,
      })
      expect((await stopProcess({ target: { kind: 'process', pid: 101 } })).outcome).toBe(
        'permission'
      )
    })
  })

  describe('NVIDIA', () => {
    it('runs nvidia-smi under timeout, at most every 2 s', async () => {
      await snapshot()
      const smi = () => calls.filter((c) => c.prog === 'nvidia-smi')
      expect(smi()).toHaveLength(1)
      expect(smi()[0].secs).toBe(2)
      expect(smi()[0].args).toEqual([
        '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ])
      now += 1000
      await snapshot()
      expect(smi()).toHaveLength(1)
      now += 1500
      const v = await snapshot()
      expect(smi()).toHaveLength(2)
      expect(v.meters.gpus.find((g) => g.vendor === 'nvidia')?.busyPct).toBe(9)
    })

    it('does not wake a sleeping card', async () => {
      world.files['/sys/class/drm/card1/device/power/runtime_status'] = 'suspended\n'
      await snapshot()
      expect(calls.filter((c) => c.prog === 'nvidia-smi')).toEqual([])
    })

    it('stops trying when nvidia-smi is not installed', async () => {
      delete programs['nvidia-smi']
      await snapshot()
      now += 5000
      await snapshot()
      expect(calls.filter((c) => c.prog === 'nvidia-smi')).toHaveLength(1)
    })
  })
})
