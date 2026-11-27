import { describe, it, expect, vi } from 'vitest'
import { runChecks } from '../utils/runner.ts'
import type { CheckDef } from '../utils/checks.ts'
import { DEFAULT_SETTINGS } from '../types.ts'
import type { Exec } from '../../shared/shell-exec.ts'
import type { HealthFs } from '../utils/fs-scan.ts'

function fakeFs(): HealthFs {
  return {
    readDir: vi.fn(async () => []),
    readMany: vi.fn(async (paths: string[]) =>
      paths.map((path) => ({ path, content: null, error: 'ENOENT' }))
    ),
  }
}

function fakeExec(
  map: Record<string, { output?: string; missing?: boolean; code?: number }> = {}
): Exec {
  return async (cmd) => {
    const hit = map[cmd] ?? { output: '', code: 0 }
    return {
      code: hit.missing ? 127 : (hit.code ?? 0),
      output: hit.output ?? '',
      missing: !!hit.missing,
      timedOut: false,
      ms: 1,
    }
  }
}

describe('runChecks', () => {
  it('runs custom checks in waves and reports updates', async () => {
    const order: string[] = []
    const checks: CheckDef[] = [
      {
        id: 'thermals',
        stage: 'sensors',
        run: async () => {
          order.push('thermals')
          return { status: 'pass', details: { count: 0 } }
        },
      },
      {
        id: 'capacity',
        stage: 'storage',
        run: async () => {
          order.push('capacity')
          return { status: 'warn', details: { worstPct: 91, worstTarget: '/' } }
        },
      },
      {
        id: 'firmware',
        stage: 'system',
        run: async () => {
          order.push('firmware')
          return { status: 'pass', details: {} }
        },
      },
    ]
    const updates: number[] = []
    const results = await runChecks({
      fs: fakeFs(),
      exec: fakeExec(),
      signal: new AbortController().signal,
      settings: DEFAULT_SETTINGS,
      home: '/home/u',
      checks,
      onUpdate: (r) => updates.push(r.filter((x) => x.status !== 'running').length),
    })
    expect(order).toEqual(['thermals', 'capacity', 'firmware'])
    expect(results.find((r) => r.id === 'capacity')?.status).toBe('warn')
    expect(updates.length).toBeGreaterThan(0)
  })

  it('marks missing df as skipped', async () => {
    const results = await runChecks({
      fs: fakeFs(),
      exec: fakeExec({
        df: { missing: true },
        journalctl: { output: '' },
        fwupdmgr: { missing: true },
        smartctl: { missing: true },
      }),
      signal: new AbortController().signal,
      settings: DEFAULT_SETTINGS,
      home: '/home/u',
    })
    expect(results.find((r) => r.id === 'capacity')?.reason).toBe('missing')
  })
})

describe('runChecks readings', () => {
  it('passes per-sensor readings through to the result', async () => {
    const def: CheckDef = {
      id: 'thermals',
      stage: 'sensors',
      run: async () => ({
        status: 'pass',
        details: { count: 1 },
        readings: [{ label: 'Tctl (k10temp)', value: 54, unit: 'celsius', crit: 95 }],
      }),
    }
    const results = await runChecks({
      checks: [def],
      fs: fakeFs(),
      exec: fakeExec(),
      signal: new AbortController().signal,
      settings: DEFAULT_SETTINGS,
      home: '/home/u',
    })
    expect(results[0]!.readings).toEqual([
      { label: 'Tctl (k10temp)', value: 54, unit: 'celsius', crit: 95 },
    ])
  })
})
