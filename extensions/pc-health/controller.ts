import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { OMNIBAR_INDEX, moveListFocus } from '../ui-default/src/hooks/list-focus.ts'
import {
  CHECK_IDS,
  type CheckId,
  type CheckResult,
  type CheckStatus,
  type DriveReport,
  type HistoryEntry,
  type Reading,
  type RunSnapshot,
  type StatusResult,
  type Verdict,
  type RelatedResult,
} from './types.ts'
import { DISK_USAGE_ID, SYSTEM_MONITOR_ID } from './utils/diagnose.ts'
import { THERMAL_NEAR_CRIT_C } from './utils/parse-hwmon.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { parseDiagSummary, type DiagGrade, type DiagSummary } from '../shared/diag-summary.ts'
import { DetailPanel } from '../shared/detail-panel.ts'
import {
  StatusPoller,
  historyTimeLabel,
  missingPackages,
  shouldAutoRun,
} from '../shared/run-view.ts'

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
  /** Right panel has keyboard focus: ↑↓ scroll it instead of moving the row. */
  detailFocused: boolean
  error: string | null
  /** Installed diagnostic tools listed as a hub (Network Doctor, Speed Test, Disk Usage). */
  related: DiagSummary[]
}

export interface Row {
  label: string
  value: string
}

/** One hub row: another diagnostic tool and its latest result. */
export interface RelatedRow {
  toolId: string
  label: string
  value: string
  tag: string
  grade: DiagGrade | null
  running: boolean
}

/** Bottom of a temperature bar: room temperature, no sensor reads much lower. */
export const TEMP_FLOOR_C = 20

export type TempTone = 'ok' | 'warn' | 'hot'

/** One temperature drawn from TEMP_FLOOR_C up to its limit (crit, else max). */
export interface TemperatureBar {
  label: string
  /** "57.5 °C" */
  value: string
  /** "max 70 °C · critical 95 °C" */
  limits: string
  /** Bar fill and length in °C above the floor (the bar's `value` / `max`). */
  fill: number
  range: number
  tone: TempTone
}

export type DriveTone = 'ok' | 'warn' | 'bad'

/** One disk in the Drives panel; `tone` null when it could not be read. */
export interface DriveCard {
  title: string
  tone: DriveTone | null
  rows: Row[]
}

const DRIVE_TONE: Record<'pass' | 'warn' | 'fail', DriveTone> = {
  pass: 'ok',
  warn: 'warn',
  fail: 'bad',
}
const DRIVE_ORDER = { fail: 0, warn: 1, pass: 2 } as const

export interface CheckRow {
  id: CheckId
  label: string
  status: CheckStatus
  value: string
}

export class PcHealthController extends BaseExtensionController<PcHealthState> {
  private readonly poller = new StatusPoller<StatusResult>({
    fetch: () => invoke<StatusResult>('status'),
    intervalMs: POLL_MS,
    isActive: () => this.connected,
    isRunning: () => this.running,
    onData: (res) => this.apply({ run: res.run, history: res.history }),
    onError: (err) =>
      this.store.setState({
        loaded: true,
        error: err instanceof Error ? err.message : String(err),
      }),
  })
  private connected = false
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        run: null,
        history: [],
        selectedIndex: OMNIBAR_INDEX,
        detailFocused: false,
        related: [],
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
    void this.loadRelated()
  }

  /** The hub rows; a failure only leaves them out. */
  async loadRelated(): Promise<void> {
    try {
      const res = await invoke<RelatedResult | null>('related')
      if (!this.connected) return
      const tools = Array.isArray(res?.tools) ? res.tools : []
      const related = tools.map(parseDiagSummary).filter((s): s is DiagSummary => s !== null)
      this.store.setState({ related })
      window.core?.shell?.refreshShellActions()
    } catch (err) {
      logCaughtError(EXT_ID, err, 'related')
    }
  }

  disconnect(): void {
    if (!this.connected) return
    if (this.running) void invoke('cancel').catch(() => undefined)
    this.connected = false
    this.poller.stop()
    this.detailPanel.destroy()
    this.poller.invalidate()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  get locale(): string {
    return this.t.locale || 'en'
  }

  private shouldAutoRun(): boolean {
    return shouldAutoRun(this.state, Date.now(), RERUN_AFTER_MS)
  }

  private apply(patch: Partial<PcHealthState>): void {
    this.store.setState({ ...patch, loaded: true, error: null })
    // Clearing the history removes its row; keep the selection on the list.
    if (this.state.selectedIndex > this.lastIndex) {
      this.store.setState({ selectedIndex: this.lastIndex })
    }
    window.core?.shell?.refreshShellActions()
    this.poller.schedule()
  }

  load(): Promise<void> {
    return this.poller.load()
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
      case 'drives': {
        const count = n('count') ?? 0
        const issues = n('warnings') ?? 0
        const unread = n('unread') ?? 0
        return [
          t('value.drives', { count }, count),
          issues > 0
            ? t('value.drivesIssues', { count: issues }, issues)
            : n('worstUsed') !== null
              ? t('value.drivesWear', { used: this.num(n('worstUsed')!, 0) })
              : '',
          unread > 0 ? t('value.drivesUnread', { count: unread }, unread) : '',
        ]
          .filter(Boolean)
          .join(' · ')
      }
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

  /**
   * Row 0 of the list: the overall verdict. The detail panel also shows it while
   * no row is selected (`-1`: the omnibar has focus, list focus rule).
   */
  get summarySelected(): boolean {
    return this.state.selectedIndex <= 0
  }

  /** Earlier results get their own row after the checks, when there are any. */
  get hasHistoryRow(): boolean {
    return this.state.history.length > 0
  }

  get historySelected(): boolean {
    return (
      this.hasHistoryRow &&
      this.state.selectedIndex === CHECK_IDS.length + this.state.related.length + 1
    )
  }

  /** Index of the last list row: summary, the checks, the hub tools, then history. */
  private get lastIndex(): number {
    return CHECK_IDS.length + this.state.related.length + (this.hasHistoryRow ? 1 : 0)
  }

  /** The hub tool on the selected row, if any. */
  get selectedRelated(): DiagSummary | null {
    return this.state.related[this.state.selectedIndex - CHECK_IDS.length - 1] ?? null
  }

  private relatedTag(s: DiagSummary): string {
    const t = this.t.t
    if (s.running) return t('related.running')
    return s.grade ? t(`grade.${s.grade}`) : t('related.none')
  }

  get relatedRows(): RelatedRow[] {
    return this.state.related.map((s) => ({
      toolId: s.toolId,
      label: s.title,
      value: s.headline ?? this.t.t('related.never'),
      tag: this.relatedTag(s),
      grade: s.grade,
      running: s.running,
    }))
  }

  /** Right panel for a hub row: the tool's latest result and how to open it. */
  get relatedDetailRows(): Row[] {
    const t = this.t.t
    const s = this.selectedRelated
    if (!s) return []
    return [
      { label: t('related.result'), value: s.headline ?? t('related.never') },
      {
        label: t('related.score'),
        value: s.score === null ? '—' : t('related.scoreValue', { score: s.score }),
      },
      {
        label: t('related.last'),
        value: s.finishedAt === null ? '—' : historyTimeLabel(s.finishedAt, this.locale),
      },
      { label: t('related.open'), value: t('related.openHint', { name: s.title }) },
    ]
  }

  get historyCountLabel(): string {
    const count = this.state.history.length
    return this.t.t('history.count', { count }, count)
  }

  /** Name of the selected list row (the detail panel's subject). */
  get selectedTitle(): string {
    if (this.summarySelected) return this.t.t('summary.title')
    if (this.historySelected) return this.t.t('history.title')
    return this.selectedRelated?.title ?? this.selectedRow?.label ?? ''
  }

  get selectedRow(): CheckRow | null {
    if (this.summarySelected || this.historySelected || this.selectedRelated) return null
    return this.checkRows[this.state.selectedIndex - 1] ?? null
  }

  private get selectedReadings(): Reading[] {
    const row = this.selectedRow
    return row ? (this.result(row.id)?.readings ?? []) : []
  }

  private temp(c: number): string {
    return `${this.num(c, Number.isInteger(c) ? 0 : 1)} °C`
  }

  /** Temperatures whose chip reports a limit, as bars coloured like the check judges them. */
  get temperatureBars(): TemperatureBar[] {
    const t = this.t.t
    return this.selectedReadings.flatMap((r) => {
      const crit = typeof r.crit === 'number' ? r.crit : null
      const max = typeof r.max === 'number' ? r.max : null
      const limit = crit ?? max
      if (r.unit !== 'celsius' || limit === null || limit <= TEMP_FLOOR_C) return []
      const range = limit - TEMP_FLOOR_C
      const tone: TempTone =
        crit !== null && r.value >= crit
          ? 'hot'
          : (crit !== null && r.value >= crit - THERMAL_NEAR_CRIT_C) ||
              (max !== null && r.value >= max)
            ? 'warn'
            : 'ok'
      const limits = [
        max !== null ? `${t('reading.max')} ${this.temp(max)}` : '',
        crit !== null ? `${t('reading.crit')} ${this.temp(crit)}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return [
        {
          label: r.label,
          value: this.temp(r.value),
          limits,
          fill: Math.min(range, Math.max(0, r.value - TEMP_FLOOR_C)),
          range,
          tone,
        },
      ]
    })
  }

  /** Decimal units, as drive makers count: "2.0 TB", "512 GB". */
  private bytes(n: number): string {
    const tb = n / 1e12
    return tb >= 1 ? `${this.num(tb, 1)} TB` : `${this.num(n / 1e9, 0)} GB`
  }

  /** Every disk of the Drives check, worst first (CrystalDiskInfo's Bad → Caution → Good). */
  get driveCards(): DriveCard[] {
    const row = this.selectedRow
    if (row?.id !== 'drives') return []
    const drives = [...(this.result('drives')?.drives ?? [])].sort(
      (a, b) =>
        (a.status === null ? 3 : DRIVE_ORDER[a.status]) -
        (b.status === null ? 3 : DRIVE_ORDER[b.status])
    )
    return drives.map((d) => ({
      title: d.model ?? d.device,
      tone: d.status === null ? null : DRIVE_TONE[d.status],
      rows: this.driveRows(d),
    }))
  }

  private driveRows(d: DriveReport): Row[] {
    const t = this.t.t
    const rows: Row[] = [{ label: t('drive.device'), value: d.device }]
    if (d.status === null) {
      rows.push({ label: t('drive.unread'), value: t('drive.unreadValue') })
      return rows
    }
    const add = (key: string, value: string | null) => {
      if (value !== null) rows.push({ label: t(`drive.${key}`), value })
    }
    const count = (v: number | null) => (v === null ? null : this.num(v, 0))
    const nvme = d.protocol === 'NVMe'
    add('health', t(`drive.status.${d.status}`))
    add('wear', d.wearPct === null ? null : `${this.num(d.wearPct, 0)} %`)
    if (d.spare !== null) {
      add(
        'spare',
        d.spareThreshold === null
          ? `${this.num(d.spare, 0)} %`
          : `${this.num(d.spare, 0)} % · ${t('drive.threshold')} ${this.num(d.spareThreshold, 0)} %`
      )
    }
    add('temperature', d.temperatureC === null ? null : this.temp(d.temperatureC))
    add('powerOnHours', d.powerOnHours === null ? null : `${this.num(d.powerOnHours, 0)} h`)
    add('powerCycles', count(d.powerCycles))
    add('written', d.writtenBytes === null ? null : this.bytes(d.writtenBytes))
    if (nvme) {
      add('mediaErrors', count(d.mediaErrors))
      add('criticalWarning', count(d.criticalWarning))
      add('unsafeShutdowns', count(d.unsafeShutdowns))
    } else {
      add('reallocated', count(d.reallocated))
      add('pending', count(d.pending))
      add('uncorrectable', count(d.uncorrectable))
    }
    const kind = d.ssd === null ? null : t(d.ssd ? 'drive.ssd' : 'drive.hdd')
    add('kind', [d.protocol, kind].filter(Boolean).join(' ') || null)
    add('capacity', d.capacityBytes === null ? null : this.bytes(d.capacityBytes))
    add('firmware', d.firmware)
    add('serial', d.serial)
    return rows
  }

  /** Readings without a bar: fans ("1180 RPM") and temperatures with no reported limit. */
  get readingRows(): Row[] {
    const barred = new Set(this.temperatureBars.map((b) => b.label))
    return this.selectedReadings
      .filter((r) => !barred.has(r.label))
      .map((r) => ({
        label: r.label,
        value: r.unit === 'rpm' ? `${this.num(r.value, 0)} RPM` : this.temp(r.value),
      }))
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
      return {
        label: historyTimeLabel(h.at, this.locale),
        value: this.t.t('history.value', {
          score: h.score.overall,
          verdict: this.verdictSentence(h.rule, h.params),
        }),
      }
    })
  }

  get missingPackages(): string[] {
    return missingPackages(this.state.run?.results ?? [], PACKAGE_OF)
  }

  get needsElevatedSmart(): boolean {
    return (this.state.run?.results ?? []).some(
      (r) =>
        r.id === 'drives' &&
        (r.reason === 'needsPrivileges' ||
          (typeof r.details.unread === 'number' && r.details.unread > 0))
    )
  }

  private get nextStep() {
    return this.finished?.verdict?.nextStep
  }

  private async call(channel: string): Promise<void> {
    try {
      const res = await invoke<RunSnapshot | null>(channel)
      this.poller.invalidate()
      if (res)
        this.apply({
          run: res,
          // A new run shows the summary; the list keeps focus only if it had it.
          selectedIndex:
            (channel === 'run' || channel === 'runElevatedSmart') && this.state.selectedIndex >= 0
              ? 0
              : this.state.selectedIndex,
        })
      else await this.load()
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  /** ↑↓: ↓ from the omnibar selects the summary row, ↑ on it gives focus back. */
  move(delta: number): void {
    // Row 0 is the summary; the checks follow it, then the history row.
    const next = moveListFocus(this.state.selectedIndex, delta, this.lastIndex + 1)
    if (next !== this.state.selectedIndex) this.detailPanel.reset()
    this.store.setState({ selectedIndex: next, detailFocused: false })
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

  setDetailEl(el: HTMLElement | null): void {
    this.detailPanel.setEl(el)
  }

  /** Ctrl+R: scan again, or stop the running scan. */
  runOrStop(): Promise<void> {
    return this.call(this.running ? 'cancel' : 'run')
  }

  /** Ctrl+Enter: the verdict's next step — never a new scan. */
  async nextStepAction(): Promise<void> {
    const step = this.nextStep
    if (step?.kind === 'copyCommand') {
      return this.writeClipboard(step.command, 'actions.commandCopied')
    }
    if (step?.kind === 'openTool') {
      this.openTool(step.toolId, step.query)
    }
  }

  private openTool(toolId: string, query = ''): void {
    window.core?.shell?.openTool?.(toolId, query)
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const step = this.nextStep
    const loaded = () => this.state.loaded
    const missing = this.missingPackages
    const related = this.selectedRelated
    const hasStep = () => !this.running && !!this.nextStep
    const stepLabel =
      step?.kind === 'copyCommand'
        ? t('actions.copyCommand')
        : step?.kind === 'openTool'
          ? t('actions.openSuggested')
          : ''

    return [
      pairedKeyAction({
        id: 'pc-health-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => loaded() && !this.state.detailFocused,
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      // Before the detail panel's Enter: on a hub row, Enter opens that tool.
      {
        id: 'pc-health-open-related',
        key: 'Enter',
        label: related ? t('actions.openRelated', { name: related.title }) : '',
        hint: '↵',
        section: 'actions',
        showInMenu: related !== null,
        activeOn: () => loaded() && !this.state.detailFocused && this.selectedRelated !== null,
        handler: () => {
          const s = this.selectedRelated
          if (s) this.openTool(s.toolId)
        },
      },
      ...this.detailPanel.actions(
        'pc-health',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selectedTitle],
        },
        { focusable: true, enabled: loaded }
      ),
      {
        id: 'pc-health-again',
        key: 'r',
        modifiers: ['ctrl'],
        label: this.running ? t('actions.stop') : t('actions.again'),
        hint: ['⌃', 'R'],
        section: 'actions',
        showInMenu: true,
        activeOn: loaded,
        handler: () => void this.runOrStop(),
      },
      {
        id: 'pc-health-next-step',
        key: 'Enter',
        modifiers: ['ctrl'],
        label: stepLabel,
        hint: ['⌃', '↵'],
        section: 'actions',
        showInMenu: hasStep(),
        activeOn: hasStep,
        handler: () => void this.nextStepAction(),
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
