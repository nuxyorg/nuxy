import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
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
import { EXT_ID, invoke } from './utils/ipc.ts'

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
        maskAddresses: true,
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
    // Nothing runs while the tool is closed: closing it stops the spawned commands.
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

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(patch: Partial<NetworkDoctorState>): void {
    this.store.setState({ ...patch, loaded: true, error: null })
    window.core?.shell?.refreshShellActions()
    this.schedulePoll()
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    try {
      const res = await invoke<StatusResult>('status')
      if (generation !== this.generation) return
      this.apply({ run: res.run, history: res.history, maskAddresses: res.maskAddresses })
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
  }

  /** Polls only while a run is in progress. */
  private schedulePoll(): void {
    this.stopPolling()
    if (!this.connected || !this.running) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      void this.load()
    }, POLL_MS)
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
    const t = this.t.t
    if (rule === 'dnsSlow') {
      if (params.public === undefined) return t('verdict.dnsSlowAlone', params)
      const server = (this.detail('dnsPublic', 'server') as string | undefined) ?? '1.1.1.1'
      return t('verdict.dnsSlow', { ...params, server })
    }
    if (rule === 'someFailed') {
      return t('verdict.someFailed', { check: this.checkLabel(String(params.check)) })
    }
    return t(`verdict.${rule}`, params)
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

  get selectedRow(): CheckRow | null {
    return this.checkRows[this.state.selectedIndex] ?? null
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

  /** Programs a check needed but did not find. */
  get missingPackages(): string[] {
    const missing = (this.state.run?.results ?? [])
      .filter((r) => r.reason === 'missing' && typeof r.details.missing === 'string')
      .map((r) => PACKAGE_OF[r.details.missing as string] ?? (r.details.missing as string))
    return [...new Set(missing)]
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
      this.generation++
      if (res)
        this.apply({ run: res, selectedIndex: channel === 'run' ? 0 : this.state.selectedIndex })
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

  async copy(full: boolean): Promise<void> {
    const text = this.report(!full && this.state.maskAddresses)
    if (text) await this.writeClipboard(text, 'actions.copied')
  }

  async primary(): Promise<void> {
    if (this.running) return this.call('cancel')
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
    return this.call('run')
  }

  private openTool(toolId: string, query = ''): void {
    window.core?.shell?.openTool?.(toolId, query)
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const step = this.nextStep
    const loaded = () => this.state.loaded
    const idle = () => this.state.loaded && !this.running
    const reportable = () => this.finished !== null
    const missing = this.missingPackages
    const primaryLabel = this.running
      ? t('actions.stop')
      : step?.kind === 'openPortal'
        ? t('actions.openPortal')
        : step?.kind === 'copyCommand'
          ? t('actions.copyCommand')
          : t('actions.again')

    return [
      {
        id: 'network-doctor-primary',
        key: 'Enter',
        label: primaryLabel,
        hint: '↵',
        activeOn: loaded,
        handler: () => void this.primary(),
      },
      pairedKeyAction({
        id: 'network-doctor-navigate',
        label: t('actions.navigate'),
        activeOn: loaded,
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      {
        id: 'network-doctor-again',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.again'),
        section: 'actions',
        showInMenu: !this.running,
        activeOn: idle,
        handler: () => void this.call('run'),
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
