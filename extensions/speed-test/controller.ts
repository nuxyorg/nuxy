import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { HistoryEntry, RunSnapshot, SpeedResult, StatusResult } from './types.ts'
import { formatBytes, formatMbps, formatMs, overallProgress } from './utils/format.ts'
import { scoreResult, type Grade, type QualityScore } from './utils/score.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'
import { StatusPoller, historyTimeLabel } from '../shared/run-view.ts'

/** How often a running test is polled. */
export const POLL_MS = 250

export interface SpeedTestViewState {
  loaded: boolean
  run: RunSnapshot | null
  history: HistoryEntry[]
  error: string | null
}

export interface Row {
  label: string
  value: string
}

export class SpeedTestController extends BaseExtensionController<SpeedTestViewState> {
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
  /** No list on the left: ↑↓ scroll the right panel directly while it overflows. */
  readonly detailPanel = new DetailPanel({
    isFocused: () => false,
    setFocused: () => undefined,
    refresh: () => window.core?.shell?.refreshShellActions(),
  })

  constructor(onUpdate: () => void) {
    super(EXT_ID, { loaded: false, run: null, history: [], error: null }, onUpdate)
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  connect(): void {
    this.connected = true
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.load()
  }

  disconnect(): void {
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

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(patch: Partial<SpeedTestViewState>): void {
    this.store.setState({ ...patch, loaded: true, error: null })
    window.core?.shell?.refreshShellActions()
    this.poller.schedule()
  }

  load(): Promise<void> {
    return this.poller.load()
  }

  setQuery(_query: string): void {}

  // ── Derived ─────────────────────────────────────────────────────────────────

  get running(): boolean {
    return this.state.run?.status === 'running'
  }

  /** The run on screen, else the latest saved one. */
  private get shownResult(): SpeedResult | null {
    return this.state.run?.result ?? this.state.history[0] ?? null
  }

  get phaseLabel(): string {
    const t = this.t.t
    const run = this.state.run
    if (!run) return t('phase.idle')
    return run.status === 'running' ? t(`phase.${run.phase}`) : t(`phase.${run.status}`)
  }

  /** Score of the finished run on screen (or of the latest saved one when idle). */
  get score(): QualityScore | null {
    const run = this.state.run
    if (run?.status === 'running') return null
    const r = run?.status === 'done' ? run.result : run ? null : (this.state.history[0] ?? null)
    return r ? scoreResult(r) : null
  }

  /** The big number: the score when finished, live throughput while transferring. */
  get headline(): string {
    const score = this.score
    if (score) return String(score.overall)
    const run = this.state.run
    const live = run?.status === 'running' && run.phase !== 'latency' ? run.liveMbps : null
    const value = live ?? this.shownResult?.downloadMbps ?? null
    return value === null ? this.t.t('result.pending') : formatMbps(value, this.locale)
  }

  get headlineUnit(): string {
    return this.score ? this.t.t('score.unit') : this.t.t('unit.mbps')
  }

  /** Ring value, 0…100: the score when finished, else the run's progress. */
  get percent(): number {
    const score = this.score
    if (score) return score.overall
    const run = this.state.run
    if (!run) return 0
    if (run.status === 'done') return 100
    return Math.round(overallProgress(run.phase, run.phaseProgress))
  }

  get errorText(): string | null {
    const run = this.state.run
    if (run?.status === 'error' && run.error) return this.t.t('error', { message: run.error })
    return this.state.error
  }

  private mbps(v: number | null): string {
    return v === null
      ? this.t.t('result.pending')
      : this.t.t('unit.mbpsValue', { value: formatMbps(v, this.locale) })
  }

  private ms(v: number | null): string {
    return v === null
      ? this.t.t('result.pending')
      : this.t.t('unit.ms', { value: formatMs(v, this.locale) })
  }

  private grade(g: Grade): string {
    return this.t.t(`score.grade.${g}`)
  }

  get scoreRows(): Row[] {
    const t = this.t.t
    const s = this.score
    if (!s) return []
    return [
      {
        label: t('score.overall'),
        value: t('score.overallValue', { score: s.overall, grade: this.grade(s.grade) }),
      },
      ...s.useCases.map((u) => ({ label: t(`score.useCase.${u.id}`), value: this.grade(u.grade) })),
    ]
  }

  private speed(avg: number | null, peak: number | null): string {
    if (avg === null) return this.t.t('result.pending')
    if (peak === null) return this.mbps(avg)
    return this.t.t('speedValue', { avg: this.mbps(avg), peak: this.mbps(peak) })
  }

  private loaded(median: number | null, jitter: number | null): string {
    if (median === null) return this.t.t('result.pending')
    if (jitter === null) return this.ms(median)
    return this.t.t('loadedValue', { median: this.ms(median), jitter: this.ms(jitter) })
  }

  get speedRows(): Row[] {
    const t = this.t.t
    const r = this.shownResult
    return [
      {
        label: t('result.download'),
        value: this.speed(r?.downloadMbps ?? null, r?.downloadPeakMbps ?? null),
      },
      {
        label: t('result.upload'),
        value: this.speed(r?.uploadMbps ?? null, r?.uploadPeakMbps ?? null),
      },
    ]
  }

  get latencyRows(): Row[] {
    const t = this.t.t
    const r = this.shownResult
    const ping =
      r?.pingMs != null && r.pingMinMs !== null && r.pingMaxMs !== null
        ? t('pingValue', {
            median: this.ms(r.pingMs),
            min: formatMs(r.pingMinMs, this.locale),
            max: this.ms(r.pingMaxMs),
          })
        : this.ms(r?.pingMs ?? null)
    const rows: Row[] = [
      { label: t('result.ping'), value: ping },
      { label: t('result.jitter'), value: this.ms(r?.jitterMs ?? null) },
    ]
    if (r && r.loadedDownMs !== null) {
      rows.push({
        label: t('result.whileDown'),
        value: this.loaded(r.loadedDownMs, r.loadedDownJitterMs),
      })
    }
    if (r && r.loadedUpMs !== null) {
      rows.push({
        label: t('result.whileUp'),
        value: this.loaded(r.loadedUpMs, r.loadedUpJitterMs),
      })
    }
    return rows
  }

  get connectionRows(): Row[] {
    const t = this.t.t
    const r = this.shownResult
    if (!r) return []
    const rows: Row[] = []
    if (r.server) {
      const { colo, city } = r.server
      rows.push({ label: t('result.server'), value: city ? `${city} (${colo})` : (colo ?? '') })
    }
    if (r.isp) rows.push({ label: t('result.isp'), value: r.isp })
    if (r.ip) rows.push({ label: t('result.ip'), value: r.ip })
    if (r.bytesDown + r.bytesUp > 0) {
      rows.push({
        label: t('result.data'),
        value: t('result.dataValue', {
          down: formatBytes(r.bytesDown, this.locale),
          up: formatBytes(r.bytesUp, this.locale),
        }),
      })
    }
    return rows
  }

  get historyRows(): Row[] {
    const t = this.t.t
    return this.state.history.map((h) => {
      return {
        label: historyTimeLabel(h.at, this.locale),
        value: t('history.value', {
          down: this.mbps(h.downloadMbps),
          up: this.mbps(h.uploadMbps),
          ping: this.ms(h.pingMs),
          score: scoreResult(h)?.overall ?? t('result.pending'),
        }),
      }
    })
  }

  /** A finished result to copy: the run on screen when done, else the latest saved one. */
  private get copyable(): SpeedResult | null {
    const run = this.state.run
    if (run?.status === 'done') return run.result
    if (run?.status === 'running') return null
    return this.state.history[0] ?? null
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private async call(channel: string): Promise<void> {
    try {
      const res = await invoke<RunSnapshot | null>(channel)
      this.poller.invalidate()
      if (res) this.apply({ run: res })
      else await this.load()
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  setDetailEl(el: HTMLElement | null): void {
    this.detailPanel.setEl(el)
  }

  syncDetailScroll(): void {
    this.detailPanel.sync()
  }

  /** Ctrl+R: start a test, or stop the running one. */
  async primary(): Promise<void> {
    await this.call(this.running ? 'cancel' : 'start')
  }

  async copy(): Promise<void> {
    const r = this.copyable
    if (!r) return
    const text = this.t.t('summary', {
      down: this.mbps(r.downloadMbps),
      up: this.mbps(r.uploadMbps),
      ping: this.ms(r.pingMs),
      jitter: this.ms(r.jitterMs),
      score: scoreResult(r)?.overall ?? this.t.t('result.pending'),
    })
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('actions.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  async clearHistory(): Promise<void> {
    await this.call('clearHistory')
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const run = this.state.run
    const hasHistory = this.state.history.length > 0
    return [
      {
        id: 'speed-test-again',
        key: 'r',
        modifiers: ['ctrl'],
        label: this.running ? t('actions.stop') : run ? t('actions.again') : t('actions.start'),
        hint: ['⌃', 'R'],
        activeOn: () => this.state.loaded,
        handler: () => void this.primary(),
      },
      ...this.detailPanel.actions(
        'speed-test',
        {
          scroll: t('actions.scrollDetail'),
          focus: '',
          back: '',
          breadcrumb: [],
        },
        { focusable: false, enabled: () => this.state.loaded }
      ),
      {
        id: 'speed-test-copy',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copy'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: this.copyable !== null,
        activeOn: () => this.copyable !== null,
        handler: () => void this.copy(),
      },
      {
        id: 'speed-test-clear',
        // Ctrl+K only: rare and not undoable; plain Delete keeps editing the omnibar.
        label: t('actions.clear'),
        section: 'actions',
        showInMenu: hasHistory,
        activeOn: () => this.state.history.length > 0 && !this.running,
        handler: () => void this.clearHistory(),
      },
    ]
  }
}
