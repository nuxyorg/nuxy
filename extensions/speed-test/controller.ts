import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { HistoryEntry, RunSnapshot, SpeedResult, StatusResult } from './types.ts'
import { formatBytes, formatMbps, formatMs, overallProgress } from './utils/format.ts'
import { scoreResult, type Grade, type QualityScore } from './utils/score.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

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

const pad = (n: number) => String(n).padStart(2, '0')

export class SpeedTestController extends BaseExtensionController<SpeedTestViewState> {
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private connected = false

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
    this.stopPolling()
    this.generation++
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

  /** Polls only while a test runs. */
  private schedulePoll(): void {
    this.stopPolling()
    if (!this.connected || this.state.run?.status !== 'running') return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      void this.load()
    }, POLL_MS)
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
      const d = new Date(h.at)
      const date = d.toLocaleDateString(this.locale, { day: 'numeric', month: 'short' })
      return {
        label: `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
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
      this.generation++
      if (res) this.apply({ run: res })
      else await this.load()
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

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
        id: 'speed-test-primary',
        key: 'Enter',
        label: this.running ? t('actions.stop') : run ? t('actions.again') : t('actions.start'),
        hint: '↵',
        activeOn: () => this.state.loaded,
        handler: () => void this.primary(),
      },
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
        key: 'Delete',
        label: t('actions.clear'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: hasHistory,
        activeOn: () => this.state.history.length > 0 && !this.running,
        handler: () => void this.clearHistory(),
      },
    ]
  }
}
