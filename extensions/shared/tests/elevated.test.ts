import { describe, it, expect, vi } from 'vitest'
import { runElevated } from '../elevated.ts'

function core(run: (...a: any[]) => any) {
  return { elevate: { run: vi.fn(run) } } as any
}

describe('runElevated', () => {
  it('runs through core.elevate and returns code and output', async () => {
    const c = core(async () => ({ code: 0, stdout: 'ok', stderr: '', viaSession: true }))
    expect(await runElevated(c, 'kill', ['-TERM', '42'], 10)).toEqual({
      ok: true,
      code: 0,
      stdout: 'ok',
      stderr: '',
    })
    expect(c.elevate.run).toHaveBeenCalledWith({
      cmd: 'kill',
      args: ['-TERM', '42'],
      timeoutSecs: 10,
    })
  })

  it('reports a time-out as exit 124 (like timeout(1))', async () => {
    const c = core(async () => ({
      code: 137,
      stdout: '',
      stderr: '',
      viaSession: true,
      timedOut: true,
    }))
    expect(await runElevated(c, 'journalctl', [], 5)).toMatchObject({ ok: true, code: 124 })
  })

  it('reports pkexec missing as a missing program', async () => {
    const c = core(async () => {
      throw new Error('unavailable: pkexec is not installed')
    })
    expect(await runElevated(c, 'kill', [], 5)).toEqual({ ok: false, missing: 'pkexec' })
  })

  it('reports a program the admin session cannot find as missing', async () => {
    const c = core(async () => ({
      code: 127,
      stdout: '',
      stderr: 'spawn paccache ENOENT',
      viaSession: true,
    }))
    expect(await runElevated(c, 'paccache', ['-rk1'], 5)).toEqual({
      ok: false,
      missing: 'paccache',
    })
  })

  it('keeps pkexec 127 (not authorized) without a session as a plain exit code', async () => {
    const c = core(async () => ({ code: 127, stdout: '', stderr: '', viaSession: false }))
    expect(await runElevated(c, 'kill', [], 5)).toMatchObject({ ok: true, code: 127 })
  })

  it('turns other kernel errors into a failed run', async () => {
    const c = core(async () => {
      throw new Error('Permission Denied: lacks "elevate"')
    })
    expect(await runElevated(c, 'kill', [], 5)).toMatchObject({ ok: true, code: 1 })
  })
})
