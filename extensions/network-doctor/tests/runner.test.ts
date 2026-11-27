import { describe, it, expect, vi } from 'vitest'
import type { CheckDef } from '../utils/checks.ts'
import { MissingCommandError } from '../../shared/shell-exec.ts'
import { reconcile, runChecks } from '../utils/runner.ts'
import { healthyResults, patch } from './helpers.ts'
import type { CheckId, CheckResult } from '../types.ts'

const SETTINGS = {
  pingTarget: '1.1.1.1',
  dnsDomains: ['cloudflare.com'],
  keepHistory: true,
  maskAddresses: true,
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** A check that logs its start and end, and finishes when released. */
function gated(id: CheckId, stage: CheckDef['stage'], log: string[], deps?: CheckId[]) {
  const gate = deferred()
  const def: CheckDef = {
    id,
    stage,
    deps,
    run: async () => {
      log.push(`start ${id}`)
      await gate.promise
      log.push(`end ${id}`)
      return { status: 'pass', details: {} }
    },
  }
  return { def, release: gate.resolve }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

function run(checks: CheckDef[], extra: Partial<Parameters<typeof runChecks>[0]> = {}) {
  return runChecks({
    checks,
    exec: vi.fn(),
    fetch: vi.fn(),
    signal: new AbortController().signal,
    settings: SETTINGS,
    ...extra,
  })
}

describe('runChecks', () => {
  it('runs the checks of a stage in parallel and the stages in order', async () => {
    const log: string[] = []
    const a = gated('interface', 'local', log)
    const b = gated('clock', 'local', log)
    const c = gated('gateway', 'router', log)
    const d = gated('mtu', 'path', log)
    const done = run([d.def, c.def, b.def, a.def])
    await tick()
    expect([...log].sort()).toEqual(['start clock', 'start interface'])
    b.release()
    await tick()
    expect(log).not.toContain('start gateway')
    a.release()
    await tick()
    expect(log.at(-1)).toBe('start gateway')
    c.release()
    await tick()
    expect(log.at(-1)).toBe('start mtu')
    d.release()
    const results = await done
    expect(results.map((r) => r.status)).toEqual(['pass', 'pass', 'pass', 'pass'])
  })

  it('runs the router, DNS and internet stages together (the two pings in parallel)', async () => {
    const log: string[] = []
    const checks = [
      gated('gateway', 'router', log),
      gated('dnsSystem', 'dns', log),
      gated('internet', 'internet', log),
    ]
    const done = run(checks.map((c) => c.def))
    await tick()
    expect([...log].sort()).toEqual(['start dnsSystem', 'start gateway', 'start internet'])
    checks.forEach((c) => c.release())
    await done
  })

  it('returns the results in display order', async () => {
    const log: string[] = []
    const checks = [gated('gateway', 'router', log), gated('interface', 'local', log)]
    checks.forEach((c) => c.release())
    const results = await run(checks.map((c) => c.def))
    expect(results.map((r) => r.id)).toEqual(['interface', 'gateway'])
  })

  it('waits for a dependency within the same stage', async () => {
    const log: string[] = []
    const a = gated('interface', 'local', log)
    const b = gated('link', 'local', log, ['interface'])
    const done = run([a.def, b.def])
    await tick()
    expect(log).toEqual(['start interface'])
    a.release()
    await tick()
    expect(log).toEqual(['start interface', 'end interface', 'start link'])
    b.release()
    await done
  })

  it('reports each finished check as it lands', async () => {
    const updates: CheckResult[][] = []
    const log: string[] = []
    const a = gated('interface', 'local', log)
    const done = run([a.def, gated('gateway', 'router', log).def], {
      onUpdate: (r) => updates.push(r),
    })
    await tick()
    expect(updates[0].map((r) => r.status)).toEqual(['running', 'running'])
    a.release()
    await tick()
    expect(updates.at(-1)!.map((r) => r.status)).toEqual(['pass', 'running'])
    done.catch(() => {})
  })

  it('a missing program skips the check with a reason, the run goes on', async () => {
    const results = await run([
      {
        id: 'link',
        stage: 'local',
        run: async () => {
          throw new MissingCommandError('nmcli')
        },
      },
      { id: 'gateway', stage: 'router', run: async () => ({ status: 'pass', details: {} }) },
    ])
    expect(results[0]).toEqual({
      id: 'link',
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'nmcli' },
    })
    expect(results[1].status).toBe('pass')
  })

  it('a check that throws fails with the error, never crashing the run', async () => {
    const results = await run([
      {
        id: 'clock',
        stage: 'local',
        run: async () => {
          throw new Error('odd output')
        },
      },
      { id: 'gateway', stage: 'router', run: async () => ({ status: 'pass', details: {} }) },
    ])
    expect(results[0]).toMatchObject({ status: 'fail', error: 'odd output' })
    expect(results[1].status).toBe('pass')
  })

  it('skips a check whose precondition fails, without running it', async () => {
    const runGateway = vi.fn()
    const results = await run([
      { id: 'interface', stage: 'local', run: async () => ({ status: 'fail', details: {} }) },
      {
        id: 'gateway',
        stage: 'router',
        skip: (r) => (r.status('interface') === 'fail' ? 'offline' : null),
        run: runGateway,
      },
    ])
    expect(runGateway).not.toHaveBeenCalled()
    expect(results[1]).toEqual({ id: 'gateway', status: 'skipped', reason: 'offline', details: {} })
  })

  it('cancelling stops before the next stage and rejects', async () => {
    const ctl = new AbortController()
    const log: string[] = []
    const a = gated('interface', 'local', log)
    const later = vi.fn()
    const done = run([a.def, { id: 'gateway', stage: 'router', run: later }], {
      signal: ctl.signal,
    })
    await tick()
    ctl.abort()
    a.release()
    await expect(done).rejects.toThrow(/abort/i)
    expect(later).not.toHaveBeenCalled()
  })

  it('passes the settings, exec and earlier results to each check', async () => {
    const exec = vi.fn()
    let seen: unknown
    await run(
      [
        {
          id: 'interface',
          stage: 'local',
          run: async () => ({ status: 'pass', details: { dev: 'eno1' } }),
        },
        {
          id: 'gateway',
          stage: 'router',
          run: async (ctx) => {
            seen = [ctx.exec, ctx.settings.pingTarget, ctx.results.str('interface', 'dev')]
            return { status: 'pass', details: {} }
          },
        },
      ],
      { exec }
    )
    expect(seen).toEqual([exec, '1.1.1.1', 'eno1'])
  })
})

describe('reconcile', () => {
  const silentGateway = (r: CheckResult[]) =>
    patch(r, 'gateway', {
      status: 'fail',
      details: { lossPct: 100, received: 0, medianMs: null, jitterMs: null },
    })

  it('a router that ignores ping while the internet works passes', () => {
    const g = reconcile(silentGateway(healthyResults())).find((r) => r.id === 'gateway')!
    expect(g).toMatchObject({ status: 'pass', reason: 'ignoresPing' })
  })

  it('no reply from the router while the internet also fails stays a failure', () => {
    const r = patch(silentGateway(healthyResults()), 'internet', { status: 'fail' })
    expect(reconcile(r).find((x) => x.id === 'gateway')!.status).toBe('fail')
  })

  it('partial loss at the router stays a failure', () => {
    const r = patch(healthyResults(), 'gateway', { status: 'fail', details: { lossPct: 6 } })
    expect(reconcile(r).find((x) => x.id === 'gateway')!.status).toBe('fail')
  })
})
