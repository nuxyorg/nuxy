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
  type DetailValue,
  type HistoryEntry,
  type RunSnapshot,
  type StatusResult,
  type Verdict,
} from './types.ts'
import { QUICK_SETTINGS_ID, SPEED_TEST_ID } from './utils/diagnose.ts'
import { buildReport } from './utils/report.ts'
import { verdictSentence } from './utils/summary.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'
import {
  StatusPoller,
  historyTimeLabel,
  missingPackages,
  shouldAutoRun,
} from '../shared/run-view.ts'

/** How often a running check is polled. */
export const POLL_MS = 200
/** Reopening the tool within this long after a run shows it instead of running again. */
export const RERUN_AFTER_MS = 60_000

const PACKAGES_ID = 'com.nuxy.packages'
/** Package (Arch names, as the Package Manager uses) that provides each program. */
const PACKAGE_OF: Record<string, string> = {
  nmcli: 'networkmanager',
  dig: 'bind',
  ping: 'iputils',
  ip: 'iproute2',
  getent: 'glibc',
  timedatectl: 'systemd',
}

export interface NetworkDoctorState {
  loaded: boolean
  run: RunSnapshot | null
  history: HistoryEntry[]
  maskAddresses: boolean
  selectedIndex: number
  /** Right panel has keyboard focus: ↑↓ scroll it instead of changing the row. */
  detailFocused: boolean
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

export class NetworkDoctorController extends BaseExtensionController<NetworkDoctorState> {
  private readonly poller = new StatusPoller<StatusResult>({
    fetch: () => invoke<StatusResult>('status'),
    intervalMs: POLL_MS,
    isActive: () => this.connected,
    isRunning: () => this.running,
    onData: (res) =>
      this.apply({ run: res.run, history: res.history, maskAddresses: res.maskAddresses }),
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
        maskAddresses: true,
        selectedIndex: OMNIBAR_INDEX,
        detailFocused: false,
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
    // Nothing runs while the tool is closed: closing it stops the spawned commands.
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

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(patch: Partial<NetworkDoctorState>): void {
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

  // ── Formatting ──────────────────────────────────────────────────────────────

  private num(n: number, decimals: number): string {
    return n.toLocaleString(this.locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  }

  /** Milliseconds: one decimal under 10. */
  private ms(n: number): string {
    return this.num(n, n < 10 ? 1 : 0)
  }

  private pct(n: number): string {
    return this.num(n, Number.isInteger(n) ? 0 : 1)
  }

  private result(id: CheckId): CheckResult | undefined {
    return this.state.run?.results.find((r) => r.id === id)
  }

  private detail(id: CheckId, key: string): DetailValue | undefined {
    return this.result(id)?.details[key]
  }

  private checkLabel(id: string): string {
    return this.t.t(`check.${id}`)
  }

  /** The short text of a row. */
  private valueOf(r: CheckResult): string {
    const t = this.t.t
    const d = r.details
    const n = (k: string) => (typeof d[k] === 'number' ? (d[k] as number) : null)
    const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null)
    if (r.status === 'running') return ''
    if (r.reason === 'missing') return t('reason.missing', { command: s('missing') ?? '?' })
    if (r.reason) return t(`reason.${r.reason}`)
    if (r.error) return t('reason.error', { message: r.error })

    const ping = () => {
      const med = n('medianMs')
      return med === null || n('received') === 0
        ? t('value.noReply')
        : t('value.ping', { ms: this.ms(med), loss: this.pct(n('lossPct') ?? 0) })
    }

    switch (r.id) {
      case 'interface': {
        const dev = s('dev')
        if (!dev) return t('value.noRoute')
        const address = s('ipv4') ?? s('ipv6')
        if ((n('routes') ?? 1) > 1) return t('value.routes', { dev, count: n('routes') ?? 2 })
        return address ? t('value.interface', { dev, address }) : t('value.noAddress', { dev })
      }
      case 'link':
        if (s('kind') === 'wifi') {
          const signal = n('signal') ?? 0
          return s('ssid') !== null && n('channel') !== null
            ? t('value.wifi', { ssid: s('ssid') ?? '', signal, channel: n('channel') ?? 0 })
            : t('value.wifiSignal', { signal })
        }
        return n('speedMbps') === null
          ? t('value.ethernetUnknown')
          : t('value.ethernet', { speed: n('speedMbps') ?? 0 })
      case 'clock':
        return d.synced === true ? t('value.synced') : t('value.notSynced')
      case 'vpn': {
        const name = s('vpnDev')
        const vars = s('proxy')
        if (name && vars) return t('value.vpnProxy', { name, vars })
        if (name) return t('value.vpn', { name })
        if (vars) return t('value.proxy', { vars })
        return t('value.direct')
      }
      case 'gateway':
      case 'internet':
        return ping()
      case 'dnsSystem':
      case 'dnsPublic': {
        const failures = n('failures') ?? 0
        if (failures > 0) {
          return t('value.dnsFailures', { failures, lookups: n('lookups') ?? 5 })
        }
        const med = n('medianMs')
        return med === null ? t('value.noReply') : t('value.dns', { ms: this.ms(med) })
      }
      case 'https': {
        const error = s('error')
        if (error) return t(`value.httpsError.${error}`)
        return t('value.ms', { ms: this.ms(n('ms') ?? 0) })
      }
      case 'captive':
        return r.status === 'pass'
          ? t('value.captiveNone')
          : t('value.captive', { status: n('status') ?? 0 })
      case 'ipv6':
        return r.status === 'pass'
          ? t('value.ipv6Works', { ms: this.ms(n('ms') ?? 0) })
          : t('value.ipv6Broken')
      case 'mtu':
        return t('value.mtu', { mtu: n('mtu') ?? 0 })
    }
  }

  private verdictSentence(rule: Verdict['rule'], params: Verdict['params']): string {
    const server = this.detail('dnsPublic', 'server')
    return verdictSentence(this.t.t, rule, params, typeof server === 'string' ? server : null)
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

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

  /** Ring value 0…100: the score when done, else the share of finished checks. */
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
    if (!v) return null
    if (v.rule === 'tlsFails' && v.params.via) return this.t.t('advice.tlsFailsVia', v.params)
    if (v.rule === 'someFailed') {
      return this.t.t('advice.someFailed', { check: this.checkLabel(String(v.params.check)) })
    }
    return this.t.t(`advice.${v.rule}`, v.params)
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
    return this.hasHistoryRow && this.state.selectedIndex === CHECK_IDS.length + 1
  }

  /** Index of the last list row: summary, the checks, then history when present. */
  private get lastIndex(): number {
    return CHECK_IDS.length + (this.hasHistoryRow ? 1 : 0)
  }

  get historyCountLabel(): string {
    const count = this.state.history.length
    return this.t.t('history.count', { count }, count)
  }

  /** Name of the selected list row (the detail panel's subject). */
  get selectedTitle(): string {
    if (this.summarySelected) return this.t.t('summary.title')
    if (this.historySelected) return this.t.t('history.title')
    return this.selectedRow?.label ?? ''
  }

  get selectedRow(): CheckRow | null {
    if (this.summarySelected || this.historySelected) return null
    return this.checkRows[this.state.selectedIndex - 1] ?? null
  }

  /** The selected check's raw values, labelled. */
  get detailRows(): Row[] {
    const t = this.t.t
    const row = this.selectedRow
    if (!row) return []
    const r = this.result(row.id)
    const rows: Row[] = [{ label: t('detail.status'), value: t(`status.${row.status}`) }]
    for (const [key, v] of Object.entries(r?.details ?? {})) {
      if (v === null || v === '' || key === 'kind') continue
      const value =
        typeof v === 'boolean'
          ? t(v ? 'detail.yes' : 'detail.no')
          : typeof v === 'number'
            ? this.num(v, Number.isInteger(v) ? 0 : 1)
            : v
      rows.push({ label: t(`detail.${key}`), value })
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

  /** Programs a check needed but did not find. */
  get missingPackages(): string[] {
    return missingPackages(this.state.run?.results ?? [], PACKAGE_OF)
  }

  private get nextStep() {
    return this.finished?.verdict?.nextStep
  }

  // ── Report ──────────────────────────────────────────────────────────────────

  private report(mask: boolean): string | null {
    const run = this.finished
    if (!run?.verdict || !run.score) return null
    const t = this.t.t
    const d = new Date(run.finishedAt ?? Date.now())
    const date = `${d.toLocaleDateString(this.locale, { day: 'numeric', month: 'short', year: 'numeric' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    const lines = [
      t('report.title', { date }),
      t('report.verdict', { text: this.verdictText ?? '' }),
      t('report.score', { score: run.score.overall, grade: this.gradeLabel ?? '' }),
      ...this.checkRows.map((row) =>
        t('report.line', { check: row.label, status: t(`status.${row.status}`), value: row.value })
      ),
    ]
    const ssid = this.detail('link', 'ssid')
    return buildReport(lines, { mask, secrets: typeof ssid === 'string' ? [ssid] : [] })
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private async call(channel: string): Promise<void> {
    try {
      const res = await invoke<RunSnapshot | null>(channel)
      this.poller.invalidate()
      if (res)
        this.apply({
          run: res,
          // A new run shows the summary; the list keeps focus only if it had it.
          selectedIndex:
            channel === 'run' && this.state.selectedIndex >= 0 ? 0 : this.state.selectedIndex,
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

  // ── Right panel ─────────────────────────────────────────────────────────────

  setDetailEl(el: HTMLElement | null): void {
    this.detailPanel.setEl(el)
  }

  syncDetailScroll(): void {
    this.detailPanel.sync()
  }

  focusDetail(): void {
    this.detailPanel.focus()
  }

  private async writeClipboard(text: string, toast: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t(toast))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  async copy(full: boolean): Promise<void> {
    const text = this.report(!full && this.state.maskAddresses)
    if (text) await this.writeClipboard(text, 'actions.copied')
  }

  /** Ctrl+R: run the checks again, or stop the running ones. */
  runOrStop(): Promise<void> {
    return this.call(this.running ? 'cancel' : 'run')
  }

  /** Ctrl+Enter: the verdict's local, safe next step — never a new run. */
  async nextStepAction(): Promise<void> {
    const step = this.nextStep
    if (step?.kind === 'openPortal') {
      try {
        await invoke('openPortal')
      } catch (err) {
        logCaughtError(EXT_ID, err, 'openPortal')
      }
      return
    }
    if (step?.kind === 'copyCommand') {
      return this.writeClipboard(step.command, 'actions.commandCopied')
    }
  }

  private openTool(toolId: string, query = ''): void {
    window.core?.shell?.openTool?.(toolId, query)
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const step = this.nextStep
    const loaded = () => this.state.loaded
    const reportable = () => this.finished !== null
    const missing = this.missingPackages
    const hasStep = () =>
      !this.running &&
      (this.nextStep?.kind === 'openPortal' || this.nextStep?.kind === 'copyCommand')
    const stepLabel =
      step?.kind === 'openPortal'
        ? t('actions.openPortal')
        : step?.kind === 'copyCommand'
          ? t('actions.copyCommand')
          : ''

    return [
      pairedKeyAction({
        id: 'network-doctor-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => loaded() && !this.state.detailFocused,
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      ...this.detailPanel.actions(
        'network-doctor',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selectedTitle],
        },
        { focusable: true, enabled: loaded }
      ),
      {
        id: 'network-doctor-again',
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
        id: 'network-doctor-next-step',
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
        id: 'network-doctor-copy',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copy'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: reportable(),
        activeOn: reportable,
        handler: () => void this.copy(false),
      },
      {
        id: 'network-doctor-copy-full',
        key: 'c',
        modifiers: ['ctrl', 'shift'],
        label: t('actions.copyFull'),
        section: 'actions',
        showInMenu: reportable(),
        activeOn: reportable,
        handler: () => void this.copy(true),
      },
      {
        id: 'network-doctor-speed-test',
        label: t('actions.speedTest'),
        section: 'tools',
        showInMenu: true,
        activeOn: loaded,
        handler: () => this.openTool(SPEED_TEST_ID),
      },
      {
        id: 'network-doctor-wifi',
        label: t('actions.wifi'),
        section: 'tools',
        showInMenu: true,
        activeOn: loaded,
        handler: () => this.openTool(QUICK_SETTINGS_ID, '@wifi'),
      },
      {
        id: 'network-doctor-install',
        label: t('actions.install', { packages: missing.join(', ') }),
        section: 'tools',
        showInMenu: missing.length > 0,
        activeOn: () => this.missingPackages.length > 0,
        handler: () => this.openTool(PACKAGES_ID, this.missingPackages.join(' ')),
      },
      {
        id: 'network-doctor-clear',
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
