import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  CHECK_IDS,
  type CheckId,
  type CheckResult,
  type CheckStatus,
  type HistoryEntry,
  type RunSnapshot,
  type StatusResult,
  type Verdict,
} from './types.ts'
import { DISK_USAGE_ID, SYSTEM_MONITOR_ID } from './utils/diagnose.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

export const POLL_MS = 200
export const RERUN_AFTER_MS = 60_000

const PACKAGES_ID = 'com.nuxy.packages'
const PACKAGE_OF: Record<string, string> = {
  smartctl: 'smartmontools',
  nvme: 'nvme-cli',
  fwupdmgr: 'fwupd',
  journalctl: 'systemd',
  pkexec: 'polkit',
  df: 'coreutils',
}

export interface PcHealthState {
  loaded: boolean
  run: RunSnapshot | null
  history: HistoryEntry[]
  selectedIndex: number
  error: string | null
}

export interface Row {
  label: string
  value: string
}

export interface CheckRow {
  id: CheckId
  label: string
  status: CheckStatus
  value: string
}

const pad = (n: number) => String(n).padStart(2, '0')

export class PcHealthController extends BaseExtensionController<PcHealthState> {
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private connected = false

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        run: null,
        history: [],
        selectedIndex: 0,
        error: null,
      },
      onUpdate
    )
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  connect(): void {
    this.connected = true
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.load().then(() => {
      if (this.connected && this.shouldAutoRun()) void this.call('run')
    })
  }

  disconnect(): void {
    if (!this.connected) return
    if (this.running) void invoke('cancel').catch(() => undefined)
    this.connected = false
    this.stopPolling()
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  get locale(): string {
    return this.t.locale || 'en'
  }

  private shouldAutoRun(): boolean {
    const run = this.state.run
    if (!this.state.loaded || this.state.error) return false
    if (!run) return true
    if (run.status === 'running' || run.finishedAt === null) return false
    return Date.now() - run.finishedAt > RERUN_AFTER_MS
  }

  private apply(patch: Partial<PcHealthState>): void {
    this.store.setState({ ...patch, loaded: true, error: null })
    window.core?.shell?.refreshShellActions()
    this.schedulePoll()
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    try {
      const res = await invoke<StatusResult>('status')
      if (generation !== this.generation) return
      this.apply({ run: res.run, history: res.history })
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
  }

  private schedulePoll(): void {
    this.stopPolling()
    if (!this.connected || !this.running) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      void this.load()
    }, POLL_MS)
  }

  setQuery(_query: string): void {}

  private num(n: number, decimals: number): string {
    return n.toLocaleString(this.locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  }

  private result(id: CheckId): CheckResult | undefined {
    return this.state.run?.results.find((r) => r.id === id)
  }

  private checkLabel(id: string): string {
    return this.t.t(`check.${id}`)
  }

  private valueOf(r: CheckResult): string {
    const t = this.t.t
    const d = r.details
    const n = (k: string) => (typeof d[k] === 'number' ? (d[k] as number) : null)
    const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null)
    if (r.status === 'running') return ''
    if (r.reason === 'missing') return t('reason.missing', { command: s('missing') ?? '?' })
    if (r.reason) return t(`reason.${r.reason}`)
    if (r.error) return t('reason.error', { message: r.error })

    switch (r.id) {
      case 'thermals':
        return n('hottestC') === null
          ? t('value.noSensors')
          : t('value.temp', {
              c: this.num(n('hottestC')!, 0),
              label: s('hottest') ?? '',
            })
      case 'fans':
        return t('value.fans', { max: n('maxRpm') ?? 0, stopped: n('stopped') ?? 0 })
      case 'battery':
        return n('worstPct') === null
          ? t('value.batteryUnknown')
          : t('value.battery', { pct: this.num(n('worstPct')!, 0) })
      case 'drives':
        return n('worstUsed') === null
          ? t('value.drivesOk', { count: n('count') ?? 0 })
          : t('value.drivesWear', { used: this.num(n('worstUsed')!, 0) })
      case 'capacity':
        return n('worstPct') === null
          ? t('value.capacityUnknown')
          : t('value.capacity', {
              pct: this.num(n('worstPct')!, 0),
              target: s('worstTarget') ?? '/',
            })
      case 'raid':
        return t('value.raid', {
          count: n('count') ?? 0,
          degraded: n('degraded') ?? 0,
        })
      case 'ecc':
        return t('value.ecc', { ce: n('ce') ?? 0, ue: n('ue') ?? 0 })
      case 'hardwareErrors':
        return n('count') === 0
          ? t('value.noErrors')
          : t('value.errors', { count: n('count') ?? 0, tags: s('tags') ?? '' })
      case 'firmware':
        return t('value.firmware', {
          version: s('version') ?? '—',
          age: n('ageYears') ?? 0,
          pending: n('pending') ?? 0,
        })
    }
  }

  private verdictSentence(rule: Verdict['rule'], params: Verdict['params']): string {
    return this.t.t(`verdict.${rule}`, params)
  }

  get running(): boolean {
    return this.state.run?.status === 'running'
  }

  private get finished(): RunSnapshot | null {
    const run = this.state.run
    return run?.status === 'done' ? run : null
  }

  get stateLabel(): string {
    const run = this.state.run
    return this.t.t(run ? `state.${run.status}` : 'state.idle')
  }

  get headline(): string {
    const score = this.finished?.score
    return score ? String(score.overall) : '—'
  }

  get gradeLabel(): string | null {
    const score = this.finished?.score
    return score ? this.t.t(`grade.${score.grade}`) : null
  }

  get percent(): number {
    const run = this.state.run
    if (!run) return 0
    if (run.status === 'done' && run.score) return run.score.overall
    const total = CHECK_IDS.length
    const finished = run.results.filter((r) => r.status !== 'running').length
    return Math.round((finished / total) * 100)
  }

  get verdictText(): string | null {
    const run = this.state.run
    if (run?.status === 'running') return this.t.t('verdict.running')
    const v = this.finished?.verdict
    return v ? this.verdictSentence(v.rule, v.params) : null
  }

  get adviceText(): string | null {
    const v = this.finished?.verdict
    return v ? this.t.t(`advice.${v.rule}`, v.params) : null
  }

  get errorText(): string | null {
    const run = this.state.run
    if (run?.status === 'error' && run.error) return this.t.t('error', { message: run.error })
    return this.state.error
  }

  get checkRows(): CheckRow[] {
    const results = this.state.run?.results ?? []
    return CHECK_IDS.map((id) => {
      const r = results.find((x) => x.id === id) ?? { id, status: 'running' as const, details: {} }
      return { id, label: this.checkLabel(id), status: r.status, value: this.valueOf(r) }
    })
  }

  get selectedRow(): CheckRow | null {
    return this.checkRows[this.state.selectedIndex] ?? null
  }

  get detailRows(): Row[] {
    const t = this.t.t
    const row = this.selectedRow
    if (!row) return []
    const r = this.result(row.id)
    const rows: Row[] = [{ label: t('detail.status'), value: t(`status.${row.status}`) }]
    for (const [key, v] of Object.entries(r?.details ?? {})) {
      if (v === null || v === '' || key === 'sample') continue
      const value =
        typeof v === 'boolean'
          ? t(v ? 'detail.yes' : 'detail.no')
          : typeof v === 'number'
            ? this.num(v, Number.isInteger(v) ? 0 : 1)
            : String(v)
      rows.push({ label: t(`detail.${key}`), value })
    }
    if (typeof r?.details.sample === 'string' && r.details.sample) {
      rows.push({ label: t('detail.sample'), value: r.details.sample })
    }
    rows.push({ label: t('detail.about'), value: t(`about.${row.id}`) })
    return rows
  }

  get historyRows(): Row[] {
    return this.state.history.map((h) => {
      const d = new Date(h.at)
      const date = d.toLocaleDateString(this.locale, { day: 'numeric', month: 'short' })
      return {
        label: `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
        value: this.t.t('history.value', {
          score: h.score.overall,
          verdict: this.verdictSentence(h.rule, h.params),
        }),
      }
    })
  }

  get missingPackages(): string[] {
    const missing = (this.state.run?.results ?? [])
      .filter((r) => r.reason === 'missing' && typeof r.details.missing === 'string')
      .map((r) => PACKAGE_OF[r.details.missing as string] ?? (r.details.missing as string))
    return [...new Set(missing)]
  }

  get needsElevatedSmart(): boolean {
    return (this.state.run?.results ?? []).some(
      (r) => r.id === 'drives' && r.reason === 'needsPrivileges'
    )
  }

  private get nextStep() {
    return this.finished?.verdict?.nextStep
  }

  private async call(channel: string): Promise<void> {
    try {
      const res = await invoke<RunSnapshot | null>(channel)
      this.generation++
      if (res)
        this.apply({
          run: res,
          selectedIndex:
            channel === 'run' || channel === 'runElevatedSmart' ? 0 : this.state.selectedIndex,
        })
      else await this.load()
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  move(delta: number): void {
    const max = CHECK_IDS.length - 1
    const next = Math.min(Math.max(this.state.selectedIndex + delta, 0), max)
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  private async writeClipboard(text: string, toast: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t(toast))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  async primary(): Promise<void> {
    if (this.running) return this.call('cancel')
    const step = this.nextStep
    if (step?.kind === 'copyCommand') {
      return this.writeClipboard(step.command, 'actions.commandCopied')
    }
    if (step?.kind === 'openTool') {
      this.openTool(step.toolId, step.query)
      return
    }
    return this.call('run')
  }

  private openTool(toolId: string, query = ''): void {
    window.core?.shell?.openTool?.(toolId, query)
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const step = this.nextStep
    const loaded = () => this.state.loaded
    const idle = () => this.state.loaded && !this.running
    const missing = this.missingPackages
    const primaryLabel = this.running
      ? t('actions.stop')
      : step?.kind === 'copyCommand'
        ? t('actions.copyCommand')
        : step?.kind === 'openTool'
          ? t('actions.openSuggested')
          : t('actions.again')

    return [
      {
        id: 'pc-health-primary',
        key: 'Enter',
        label: primaryLabel,
        hint: '↵',
        activeOn: loaded,
        handler: () => void this.primary(),
      },
      pairedKeyAction({
        id: 'pc-health-navigate',
        label: t('actions.navigate'),
        activeOn: loaded,
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      {
        id: 'pc-health-again',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.again'),
        section: 'actions',
        showInMenu: !this.running,
        activeOn: idle,
        handler: () => void this.call('run'),
      },
      {
        id: 'pc-health-elevated',
        label: t('actions.elevatedSmart'),
        section: 'actions',
        showInMenu: this.needsElevatedSmart,
        activeOn: () => this.needsElevatedSmart && !this.running,
        handler: () => void this.call('runElevatedSmart'),
      },
      {
        id: 'pc-health-monitor',
        label: t('actions.systemMonitor'),
        section: 'tools',
        showInMenu: true,
        activeOn: loaded,
        handler: () => this.openTool(SYSTEM_MONITOR_ID),
      },
      {
        id: 'pc-health-disk',
        label: t('actions.diskUsage'),
        section: 'tools',
        showInMenu: true,
        activeOn: loaded,
        handler: () => this.openTool(DISK_USAGE_ID),
      },
      {
        id: 'pc-health-install',
        label: t('actions.install', { packages: missing.join(', ') }),
        section: 'tools',
        showInMenu: missing.length > 0,
        activeOn: () => this.missingPackages.length > 0,
        handler: () => this.openTool(PACKAGES_ID, this.missingPackages.join(' ')),
      },
      {
        id: 'pc-health-clear',
        key: 'Delete',
        label: t('actions.clear'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: this.state.history.length > 0,
        activeOn: () => this.state.history.length > 0 && !this.running,
        handler: () => void this.call('clearHistory'),
      },
    ]
  }
}
