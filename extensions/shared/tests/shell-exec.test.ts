import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  MissingCommandError,
  WATCHDOG_MS,
  createShellExec,
  requireCommand,
  type ExecResult,
} from '../shell-exec.ts'

interface FakeProc {
  cmd: string
  args: string[]
  data: (chunk: string) => void
  close: (code: number | null) => void
  kill: ReturnType<typeof vi.fn>
}

let spawned: FakeProc[]

function fakeSpawn(cmd: string, args: string[]) {
  const p = { cmd, args, kill: vi.fn() } as unknown as FakeProc
  spawned.push(p)
  return {
    onData: (h: (chunk: string) => void) => {
      p.data = h
    },
    onClose: (h: (code: number | null) => void) => {
      p.close = h
    },
    kill: (signal?: string) => {
      p.kill(signal)
      // A killed process closes without an exit code.
      queueMicrotask(() => p.close(null))
    },
  }
}

describe('createShellExec', () => {
  let ctl: AbortController
  beforeEach(() => {
    vi.useFakeTimers()
    spawned = []
    ctl = new AbortController()
  })
  afterEach(() => vi.useRealTimers())

  it('runs the command through sh with stderr merged, without a shell string', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const done = exec('ping', ['-n', '-c', '1', '1.1.1.1'])
    expect(spawned[0].cmd).toBe('sh')
    expect(spawned[0].args).toEqual([
      '-c',
      'exec "$0" "$@" 2>&1',
      'ping',
      '-n',
      '-c',
      '1',
      '1.1.1.1',
    ])
    spawned[0].data('64 bytes')
    spawned[0].data(' from 1.1.1.1\n')
    await vi.advanceTimersByTimeAsync(42)
    spawned[0].close(0)
    expect(await done).toEqual({
      code: 0,
      output: '64 bytes from 1.1.1.1\n',
      missing: false,
      timedOut: false,
      ms: 42,
    })
  })

  it('reports a missing program (exit 127) instead of failing', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const done = exec('nmcli', [])
    spawned[0].data('sh: line 1: exec: nmcli: not found\n')
    spawned[0].close(127)
    expect((await done).missing).toBe(true)
  })

  it('kills a command after the 10 s watchdog', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const done = exec('ping', ['192.0.2.1'])
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS - 1)
    expect(spawned[0].kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(spawned[0].kill).toHaveBeenCalledWith('SIGKILL')
    expect(await done).toMatchObject({ code: null, timedOut: true })
    expect(WATCHDOG_MS).toBe(10_000)
  })

  it('takes a shorter time limit per command', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const done = exec('dig', [], { timeoutMs: 3000 })
    await vi.advanceTimersByTimeAsync(3000)
    expect((await done).timedOut).toBe(true)
  })

  it('cancelling kills every running command', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const a = exec('ping', ['a'])
    const b = exec('ping', ['b'])
    ctl.abort()
    expect(spawned[0].kill).toHaveBeenCalledWith('SIGKILL')
    expect(spawned[1].kill).toHaveBeenCalledWith('SIGKILL')
    expect((await a).code).toBeNull()
    expect((await b).code).toBeNull()
  })

  it('does not start a command after cancelling', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    ctl.abort()
    expect(await exec('ping', ['a'])).toMatchObject({ code: null, timedOut: false })
    expect(spawned).toHaveLength(0)
  })

  it('a finished command clears its watchdog', async () => {
    const exec = createShellExec(fakeSpawn, ctl.signal)
    const done = exec('ip', [])
    spawned[0].close(0)
    await done
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS)
    expect(spawned[0].kill).not.toHaveBeenCalled()
  })
})

describe('MissingCommandError / requireCommand', () => {
  const res = (missing: boolean): ExecResult => ({
    code: missing ? 127 : 0,
    output: '',
    missing,
    timedOut: false,
    ms: 1,
  })

  it('names the missing program', () => {
    const err = new MissingCommandError('smartctl')
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('MissingCommandError')
    expect(err.command).toBe('smartctl')
  })

  it('passes a found program through and throws for a missing one', () => {
    const ok = res(false)
    expect(requireCommand(ok, 'ping')).toBe(ok)
    expect(() => requireCommand(res(true), 'ping')).toThrow(MissingCommandError)
  })
})
