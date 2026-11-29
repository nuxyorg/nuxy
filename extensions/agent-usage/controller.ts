import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type { AgentUsage, UsagePayload, UsageResult } from './types.ts'
import { DetailPanel } from '../shared/detail-panel.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { agentName } from './utils/view.ts'

const RELOAD_MS = 60_000

export interface AgentUsageState {
  /** Omnibar text: filters the agents by name. */
  query: string
  result: UsageResult | null
  loading: boolean
  /** The last load failed; `result` still holds the previous data. */
  failed: boolean
  /** `-1`: the omnibar has focus and no agent row is selected (list focus rule). */
  selectedIndex: number
  /**
   * Way the detail panel should slide on the last selection change:
   * `1` = down the list (new page from below), `-1` = up, `null` = no slide.
   */
  slideDir: 1 | -1 | null
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  /** Clock for countdowns, moved on every load. */
  now: number
}

export class AgentUsageController extends BaseExtensionController<AgentUsageState> {
  private timer: ReturnType<typeof setInterval> | null = null
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        result: null,
        loading: false,
        failed: false,
        selectedIndex: OMNIBAR_INDEX,
        slideDir: null,
        detailFocused: false,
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
    this.detailPanel.destroy()
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  /** The agents whose name (or plan) matches the omnibar text. */
  get agents(): AgentUsage[] {
    const all = this.state.result?.agents ?? []
    const q = this.state.query.trim().toLocaleLowerCase()
    if (!q) return all
    return all.filter((a) =>
      [agentName(a.id), a.id, a.plan ?? ''].some((s) => s.toLocaleLowerCase().includes(q))
    )
  }

  /** Agents exist, but none matches the typed text. */
  get filteredOut(): boolean {
    return this.agents.length === 0 && (this.state.result?.agents.length ?? 0) > 0
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    // Typing returns focus to the omnibar: nothing stays selected.
    this.detailPanel.reset()
    this.store.setState({
      query,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      slideDir: null,
    })
    window.core?.shell?.refreshShellActions()
  }

  /** The agent the detail panel shows: the selected one, else the first (nothing highlighted). */
  get selectedAgent(): AgentUsage | null {
    return this.agents[Math.max(this.state.selectedIndex, 0)] ?? null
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
        selectedIndex:
          this.state.selectedIndex < 0 ? OMNIBAR_INDEX : Math.min(this.state.selectedIndex, max),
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
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.agents.length - 1)
    syncOmniBarFocus(prev, next)
    this.focusRow(prev, next)
  }

  private focusRow(prev: number, next: number): void {
    // The detail shows the first agent at -1 too: compare the agents shown.
    const from = Math.max(prev, 0)
    const to = Math.max(next, 0)
    const slideDir: 1 | -1 | null = to > from ? 1 : to < from ? -1 : null
    if (to !== from) this.detailPanel.reset()
    this.store.setState({ selectedIndex: next, slideDir, detailFocused: false })
    window.core?.shell?.refreshShellActions()
  }

  /** Clears the slide flag after the detail panel animation finishes. */
  clearSlideDir(): void {
    if (this.state.slideDir !== null) this.store.setState({ slideDir: null })
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    return [
      listNavKeyAction({
        id: 'agent-usage-navigate',
        label: t('actions.navigate'),
        activeOn: () => this.agents.length > 0 && !this.state.detailFocused,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(this.state.selectedIndex, i),
        getCount: () => this.agents.length,
      }),
      ...this.detailPanel.actions(
        'agent-usage',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selectedAgent ? agentName(this.selectedAgent.id) : ''],
        },
        { focusable: true, enabled: () => this.agents.length > 0 }
      ),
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
