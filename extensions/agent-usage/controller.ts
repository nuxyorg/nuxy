import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import type { AgentUsage, UsagePayload, UsageResult } from './types.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

const RELOAD_MS = 60_000

export interface AgentUsageState {
  result: UsageResult | null
  loading: boolean
  /** The last load failed; `result` still holds the previous data. */
  failed: boolean
  selectedIndex: number
  /**
   * Way the detail panel should slide on the last selection change:
   * `1` = down the list (new page from below), `-1` = up, `null` = no slide.
   */
  slideDir: 1 | -1 | null
  /** Clock for countdowns, moved on every load. */
  now: number
}

export class AgentUsageController extends BaseExtensionController<AgentUsageState> {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        result: null,
        loading: false,
        failed: false,
        selectedIndex: 0,
        slideDir: null,
        now: Date.now(),
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.load(false)
    this.timer = setInterval(() => void this.load(false), RELOAD_MS)
    this.cleanups.push(() => {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    })
  }

  disconnect(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  get agents(): AgentUsage[] {
    return this.state.result?.agents ?? []
  }

  get selectedAgent(): AgentUsage | null {
    return this.agents[this.state.selectedIndex] ?? null
  }

  async load(force: boolean): Promise<void> {
    this.store.setState({ loading: true })
    try {
      const result = await invoke<UsageResult>('usage', { force } satisfies UsagePayload)
      const max = Math.max(0, result.agents.length - 1)
      this.store.setState({
        result,
        loading: false,
        failed: false,
        now: Date.now(),
        selectedIndex: Math.min(this.state.selectedIndex, max),
      })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'usage')
      this.store.setState({ loading: false, failed: true, now: Date.now() })
    }
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const max = Math.max(0, this.agents.length - 1)
    const next = Math.min(Math.max(raw, 0), max)
    const slideDir: 1 | -1 | null = next > prev ? 1 : next < prev ? -1 : null
    this.store.setState({ selectedIndex: next, slideDir })
    window.core?.shell?.refreshShellActions()
  }

  /** Clears the slide flag after the detail panel animation finishes. */
  clearSlideDir(): void {
    if (this.state.slideDir !== null) this.store.setState({ slideDir: null })
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    return [
      pairedKeyAction({
        id: 'agent-usage-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => this.agents.length > 1,
        negative: () => this.setSelectedIndex((prev) => prev - 1),
        positive: () => this.setSelectedIndex((prev) => prev + 1),
      }),
      {
        id: 'agent-usage-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.load(true),
      },
    ]
  }
}
