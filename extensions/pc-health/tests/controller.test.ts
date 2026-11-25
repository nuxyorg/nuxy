import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      openTool: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions } from '@nuxyorg/core'
import { CHECK_IDS, type CheckResult, type RunSnapshot, type StatusResult } from '../types.ts'
import { PcHealthController, RERUN_AFTER_MS } from '../controller.ts'

const invoke = vi.hoisted(() => vi.fn())

vi.mock('../utils/ipc.ts', () => ({
  EXT_ID: 'com.nuxy.pc-health',
  invoke: (...args: unknown[]) => invoke(...args),
}))

function doneRun(over: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    status: 'done',
    results: CHECK_IDS.map((id) => ({ id, status: 'pass' as const, details: {} })),
    verdict: { rule: 'healthy', params: {} },
    score: { overall: 100, grade: 'great' },
    startedAt: 1,
    finishedAt: Date.now(),
    error: null,
    ...over,
  }
}

describe('PcHealthController', () => {
  let ctrl: PcHealthController
  let openTool: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    vi.useFakeTimers()
    invoke.mockReset()
    openTool = vi.fn()
    window.core!.shell!.openTool = openTool
    ctrl = new PcHealthController(() => undefined)
  })

  afterEach(() => {
    ctrl.disconnect()
    vi.useRealTimers()
  })

  it('auto-runs when there is no recent scan', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'status') return { run: null, history: [] } satisfies StatusResult
      if (channel === 'run') {
        return {
          ...doneRun(),
          status: 'running',
          finishedAt: null,
          score: null,
          verdict: null,
        }
      }
      return null
    })
    ctrl.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(invoke).toHaveBeenCalledWith('status')
    expect(invoke).toHaveBeenCalledWith('run')
  })

  it('does not auto-run a fresh finished scan', async () => {
    const run = doneRun({ finishedAt: Date.now() })
    invoke.mockResolvedValue({ run, history: [] } satisfies StatusResult)
    ctrl.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['status'])
  })

  it('auto-runs when the last scan is older than RERUN_AFTER_MS', async () => {
    const run = doneRun({ finishedAt: Date.now() - RERUN_AFTER_MS - 1 })
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'status') return { run, history: [] }
      if (channel === 'run') return { ...run, status: 'running', finishedAt: null }
      return null
    })
    ctrl.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(invoke).toHaveBeenCalledWith('run')
  })

  it('opens Disk Usage / System Monitor / Packages from actions', async () => {
    const results: CheckResult[] = CHECK_IDS.map((id) => ({
      id,
      status: 'pass',
      details: {},
    }))
    Object.assign(results.find((r) => r.id === 'capacity')!, {
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'df' },
    } satisfies Partial<CheckResult>)
    invoke.mockResolvedValue({
      run: doneRun({ results }),
      history: [],
    })
    ctrl.connect()
    await vi.advanceTimersByTimeAsync(0)
    const actions = flattenShellActions(ctrl.getKeyActions())
    actions.find((a) => a.id === 'pc-health-disk')!.handler!()
    actions.find((a) => a.id === 'pc-health-monitor')!.handler!()
    actions.find((a) => a.id === 'pc-health-install')!.handler!()
    expect(openTool).toHaveBeenCalledWith('com.nuxy.disk-usage', '')
    expect(openTool).toHaveBeenCalledWith('com.nuxy.system-monitor', '')
    expect(openTool).toHaveBeenCalledWith('com.nuxy.packages', 'coreutils')
  })
})
