// cspell:words Tccd acpitz EFRX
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

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import enLocale from '../locales/en.json'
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
    const translations = flattenTranslations(enLocale)
    ;(window.core!.ipc!.invoke as ReturnType<typeof vi.fn>).mockImplementation(
      async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: true, data: { locale: 'en', dir: 'ltr', translations } }
          : { success: true, data: null }
    )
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
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['status', 'related'])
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
  describe('keys', () => {
    const all = () => flattenShellActions(ctrl.getKeyActions())
    const action = (id: string) => {
      const a = all().find((x) => x.id === id)
      if (!a) throw new Error(`no action ${id}`)
      return a
    }
    const panel = (content: number, view = 200) =>
      ({ scrollHeight: content, clientHeight: view, scrollTop: 0 }) as unknown as HTMLElement

    async function open(run: RunSnapshot): Promise<void> {
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'status') return { run, history: [] } satisfies StatusResult
        if (channel === 'run') return { ...run, status: 'running', finishedAt: null }
        if (channel === 'cancel') return { ...run, status: 'cancelled' }
        return null
      })
      ctrl.connect()
      await vi.advanceTimersByTimeAsync(0)
    }

    it('Ctrl+R runs again or stops; Enter never runs', async () => {
      await open(doneRun())
      expect(
        all().some((a) => a.key === 'Enter' && !a.modifiers?.length && a.id?.includes('primary'))
      ).toBe(false)
      const again = action('pc-health-again')
      expect(again.modifiers).toEqual(['ctrl'])
      expect(again.label).toBe(ctrl.t.t('actions.again'))
      again.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(invoke).toHaveBeenCalledWith('run')
      expect(action('pc-health-again').label).toBe(ctrl.t.t('actions.stop'))
      action('pc-health-again').handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(invoke).toHaveBeenLastCalledWith('cancel')
    })

    it('Enter and → focus the right panel only when it scrolls', async () => {
      await open(doneRun())
      expect(action('pc-health-focus-detail').key).toBe('Enter')
      expect(action('pc-health-focus-detail-arrow').key).toBe('ArrowRight')
      ctrl.setDetailEl(panel(100))
      expect(action('pc-health-focus-detail').activeOn?.()).toBe(false)
      ctrl.setDetailEl(panel(800))
      action('pc-health-focus-detail').handler!()
      expect(ctrl.state.detailFocused).toBe(true)
      expect(action('pc-health-navigate-pos').activeOn?.()).toBe(false)
      expect(action('pc-health-scroll-pos').activeOn?.()).toBe(true)
      action('pc-health-escape').handler!()
      expect(ctrl.state.detailFocused).toBe(false)
      expect(action('pc-health-navigate-pos').activeOn?.()).toBe(true)
    })

    it('Ctrl+Enter copies the next-step command, never runs', async () => {
      const writeText = vi.fn(async () => {})
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      })
      await open(
        doneRun({
          verdict: {
            rule: 'healthy',
            params: {},
            nextStep: { kind: 'copyCommand', command: 'cat /proc/mdstat' },
          },
        })
      )
      const step = action('pc-health-next-step')
      expect(step.key).toBe('Enter')
      expect(step.modifiers).toEqual(['ctrl'])
      expect(step.activeOn?.()).toBe(true)
      step.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(writeText).toHaveBeenCalledWith('cat /proc/mdstat')
      expect(invoke).not.toHaveBeenCalledWith('run')
    })

    it('without a next step, Ctrl+Enter is not offered', async () => {
      await open(doneRun())
      expect(action('pc-health-next-step').activeOn?.()).toBe(false)
    })
  })
  describe('layout like Network Doctor', () => {
    async function open(run: RunSnapshot, history: StatusResult['history'] = []): Promise<void> {
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'status') return { run, history } satisfies StatusResult
        if (channel === 'clearHistory') return null
        return null
      })
      ctrl.connect()
      await vi.advanceTimersByTimeAsync(0)
    }
    const entry = { at: 1, score: { overall: 90, grade: 'great' }, rule: 'healthy', params: {} }

    it('row 0 is the summary, the checks follow, then history when there is any', async () => {
      await open(doneRun())
      expect(ctrl.summarySelected).toBe(true)
      expect(ctrl.selectedRow).toBeNull()
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(1)
      expect(ctrl.selectedRow?.id).toBe(CHECK_IDS[0])
      ctrl.move(50)
      expect(ctrl.selectedRow?.id).toBe(CHECK_IDS.at(-1))
      expect(ctrl.hasHistoryRow).toBe(false)
      ctrl.move(-50)
      expect(ctrl.summarySelected).toBe(true)
    })

    it('the history row comes last and has its own panel', async () => {
      await open(doneRun(), [entry as never, entry as never])
      expect(ctrl.hasHistoryRow).toBe(true)
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(50)
      expect(ctrl.historySelected).toBe(true)
      expect(ctrl.selectedRow).toBeNull()
      expect(ctrl.historyRows).toHaveLength(2)
    })

    it('thermals shows every sensor reading', async () => {
      const results: CheckResult[] = CHECK_IDS.map((id) => ({ id, status: 'pass', details: {} }))
      Object.assign(results[0]!, {
        details: { count: 2, hottestC: 61.5 },
        readings: [
          { label: 'Tccd1 (k10temp)', value: 61.5, unit: 'celsius', crit: null },
          { label: 'Tctl (k10temp)', value: 54, unit: 'celsius', crit: 95 },
        ],
      })
      await open(doneRun({ results }))
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(1)
      expect(ctrl.selectedRow?.id).toBe('thermals')
      const rows = ctrl.readingRows
      expect(rows.map((r) => r.label)).toEqual(['Tccd1 (k10temp)'])
      expect(rows[0]!.value).toMatch(/^61[.,]5 °C$/)
      expect(ctrl.temperatureBars.map((b) => b.label)).toEqual(['Tctl (k10temp)'])
    })
    it('temperatures with a reported limit become bars from 20 °C to the limit', async () => {
      const results: CheckResult[] = CHECK_IDS.map((id) => ({ id, status: 'pass', details: {} }))
      Object.assign(results[0]!, {
        readings: [
          { label: 'Edge (amdgpu)', value: 93, unit: 'celsius', crit: 95, max: null },
          { label: 'Composite (nvme)', value: 84, unit: 'celsius', crit: 85, max: 82 },
          { label: 'Tctl (k10temp)', value: 57.5, unit: 'celsius', crit: 95, max: 70 },
          { label: 'Board (nct6798)', value: 45, unit: 'celsius', crit: null, max: 60 },
          { label: 'acpitz', value: 30, unit: 'celsius', crit: null, max: null },
        ],
      })
      await open(doneRun({ results }))
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(1)
      const bars = ctrl.temperatureBars
      expect(bars.map((b) => b.label)).toEqual([
        'Edge (amdgpu)',
        'Composite (nvme)',
        'Tctl (k10temp)',
        'Board (nct6798)',
      ])
      // Range 20 °C → limit (crit, else max); fill is the share of that range.
      expect(bars[2]).toMatchObject({ fill: 37.5, range: 75, tone: 'ok' })
      expect(bars[3]).toMatchObject({ fill: 25, range: 40, tone: 'ok' })
      // Tones follow the check: amber within 5 °C of crit or above max, red at crit.
      expect(bars[0]!.tone).toBe('warn')
      expect(bars[1]!.tone).toBe('warn')
      expect(bars[2]!.value).toMatch(/^57[.,]5 °C$/)
      // A sensor without any limit stays a plain row.
      expect(ctrl.readingRows.map((r) => r.label)).toEqual(['acpitz'])
    })

    it('a temperature at or over crit is red and the bar is full', async () => {
      const results: CheckResult[] = CHECK_IDS.map((id) => ({ id, status: 'pass', details: {} }))
      Object.assign(results[0]!, {
        readings: [{ label: 'Tctl (k10temp)', value: 99, unit: 'celsius', crit: 95, max: null }],
      })
      await open(doneRun({ results }))
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(1)
      expect(ctrl.temperatureBars[0]).toMatchObject({ fill: 75, range: 75, tone: 'hot' })
    })
    it('Drives shows one card per disk, worst first, with the CrystalDiskInfo values', async () => {
      const { parseSmartctlJson, driveStatus } = await import('../utils/parse-smartctl.ts')
      const nvmeFixture = (await import('./fixtures/smart-nvme.json')).default
      const sataFixture = (await import('./fixtures/smart-sata.json')).default
      const report = (f: unknown) => {
        const h = parseSmartctlJson(JSON.stringify(f))!
        return { ...h, status: driveStatus(h) }
      }
      const results: CheckResult[] = CHECK_IDS.map((id) => ({ id, status: 'pass', details: {} }))
      const drives = results.find((r) => r.id === 'drives')!
      Object.assign(drives, {
        status: 'warn',
        drives: [
          report(nvmeFixture),
          report(sataFixture),
          { ...report(nvmeFixture), device: '/dev/nvme1', model: null, status: null },
        ],
      })
      await open(doneRun({ results }))
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(1 + CHECK_IDS.indexOf('drives'))
      expect(ctrl.selectedRow?.id).toBe('drives')
      const cards = ctrl.driveCards
      expect(cards.map((c) => [c.title, c.tone])).toEqual([
        ['WDC WD40EFRX-68N32N0', 'warn'],
        ['Samsung SSD 990 PRO 2TB', 'ok'],
        ['/dev/nvme1', null],
      ])
      const values = (i: number) =>
        Object.fromEntries(cards[i]!.rows.map((r) => [r.label, r.value]))
      const sata = values(0)
      expect(sata[ctrl.t.t('drive.device')]).toBe('/dev/sdb')
      expect(sata[ctrl.t.t('drive.reallocated')]).toBe('8')
      expect(sata[ctrl.t.t('drive.pending')]).toBe('2')
      expect(sata[ctrl.t.t('drive.temperature')]).toBe('36 °C')
      const nvme = values(1)
      expect(nvme[ctrl.t.t('drive.wear')]).toBe('3 %')
      expect(nvme[ctrl.t.t('drive.written')]).toMatch(/^23[.,]4 TB$/)
      expect(nvme[ctrl.t.t('drive.capacity')]).toMatch(/^2[.,]0 TB$/)
      // SATA counters do not appear on NVMe, and the reverse.
      expect(nvme[ctrl.t.t('drive.reallocated')]).toBeUndefined()
      expect(sata[ctrl.t.t('drive.mediaErrors')]).toBeUndefined()
      // A drive that could not be read says why.
      expect(cards[2]!.rows.map((r) => r.label)).toContain(ctrl.t.t('drive.unread'))
    })
    it('the Drives row sums up the disks; unread ones keep the pkexec retry on offer', async () => {
      const results: CheckResult[] = CHECK_IDS.map((id) => ({ id, status: 'pass', details: {} }))
      Object.assign(results.find((r) => r.id === 'drives')!, {
        status: 'warn',
        details: { count: 3, warnings: 1, worstUsed: 3, unread: 1, source: 'smartctl' },
      })
      await open(doneRun({ results }))
      const row = ctrl.checkRows.find((r) => r.id === 'drives')!
      expect(row.value).toBe('3 drives · 1 needs attention · 1 not read')
      expect(ctrl.needsElevatedSmart).toBe(true)
    })
  })

  describe('hub rows', () => {
    const tool = (toolId: string, over: Record<string, unknown> = {}) => ({
      toolId,
      title: toolId === 'com.nuxy.network-doctor' ? 'Network Doctor' : 'Speed Test',
      headline: 'Everything works.',
      score: 88,
      grade: 'great',
      running: false,
      finishedAt: Date.now(),
      ...over,
    })

    async function connectWith(tools: unknown[], history: unknown[] = []) {
      const run = doneRun({ finishedAt: Date.now() })
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'status') return { run, history }
        if (channel === 'related') return { tools }
        return null
      })
      ctrl.connect()
      await vi.advanceTimersByTimeAsync(0)
    }

    const enter = () =>
      flattenShellActions(ctrl.getKeyActions()).find(
        (a) => a.key === 'Enter' && !a.modifiers?.length && a.activeOn?.() !== false
      )

    it('lists the installed tools after the checks, before the history', async () => {
      await connectWith(
        [
          tool('com.nuxy.network-doctor'),
          tool('com.nuxy.speed-test', {
            headline: null,
            score: null,
            grade: null,
            finishedAt: null,
          }),
        ],
        [{ at: 1, score: { overall: 90, grade: 'great' }, rule: 'healthy', params: {} }]
      )
      expect(ctrl.relatedRows).toEqual([
        {
          toolId: 'com.nuxy.network-doctor',
          label: 'Network Doctor',
          value: 'Everything works.',
          tag: 'Great',
          grade: 'great',
          running: false,
        },
        {
          toolId: 'com.nuxy.speed-test',
          label: 'Speed Test',
          value: 'Not run yet',
          tag: 'No result',
          grade: null,
          running: false,
        },
      ])
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(CHECK_IDS.length + 1)
      expect(ctrl.selectedRelated?.toolId).toBe('com.nuxy.network-doctor')
      expect(ctrl.selectedRow).toBeNull()
      ctrl.move(2)
      expect(ctrl.historySelected).toBe(true)
    })

    it('Enter opens the selected tool; it is not offered on other rows', async () => {
      await connectWith([tool('com.nuxy.network-doctor')])
      expect(enter()?.id).not.toBe('pc-health-open-related')
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(CHECK_IDS.length + 1)
      const action = enter()
      expect(action?.id).toBe('pc-health-open-related')
      action!.handler!()
      expect(openTool).toHaveBeenCalledWith('com.nuxy.network-doctor', '')
    })

    it("shows the selected tool's result in the right panel", async () => {
      await connectWith([tool('com.nuxy.network-doctor')])
      ctrl.move(1) // ↓ from the omnibar: the summary row
      ctrl.move(CHECK_IDS.length + 1)
      const labels = ctrl.relatedDetailRows.map((r) => r.label)
      expect(labels).toEqual(['Result', 'Score', 'Last run', 'Open'])
      expect(ctrl.relatedDetailRows[1].value).toBe('88/100')
    })

    it('shows no hub rows when the hub call fails', async () => {
      const run = doneRun({ finishedAt: Date.now() })
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'status') return { run, history: [] }
        throw new Error('down')
      })
      ctrl.connect()
      await vi.advanceTimersByTimeAsync(0)
      expect(ctrl.relatedRows).toEqual([])
    })
  })
})
