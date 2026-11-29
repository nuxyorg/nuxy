import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import { POWER_ACTIONS, requiresConfirm, type PowerAction } from './utils/commands.ts'
import { matchPowerActions } from './utils/match.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

export interface PowerState {
  query: string
  /**
   * `-1`: the omnibar has focus and no action is selected (list focus rule). Enter
   * never runs a command from the omnibar: ↓ selects it first.
   */
  selectedIndex: number
  running: PowerAction | null
}

export class PowerController extends BaseExtensionController<PowerState> {
  constructor(onUpdate: () => void) {
    super(EXT_ID, { query: '', selectedIndex: OMNIBAR_INDEX, running: null }, onUpdate)
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
  }

  disconnect(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  label(action: PowerAction): string {
    return this.t.t(`actions.${action}`)
  }

  get visibleActions(): PowerAction[] {
    const q = this.state.query.trim()
    if (q.length < 2) return [...POWER_ACTIONS]
    const labels = Object.fromEntries(POWER_ACTIONS.map((a) => [a, this.label(a)])) as Record<
      PowerAction,
      string
    >
    return matchPowerActions(q, labels)
  }

  get selectedAction(): PowerAction | null {
    return this.visibleActions[this.state.selectedIndex] ?? null
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.visibleActions.length - 1)
    syncOmniBarFocus(prev, next)
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  async run(action: PowerAction): Promise<void> {
    if (this.state.running) return
    this.store.setState({ running: action })
    try {
      await invoke('power:execute', { action })
    } catch (err) {
      logCaughtError(EXT_ID, err, `power:execute:${action}`)
      window.UI?.toast?.(this.t.t('error.failed', { action: this.label(action) }), {
        type: 'error',
      })
    } finally {
      this.store.setState({ running: null })
    }
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const count = this.visibleActions.length
    const selected = this.selectedAction
    const idle = () => this.state.running === null

    return [
      listNavKeyAction({
        id: 'power-navigate',
        label: t('actions.navigate'),
        activeOn: () => count > 0,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => {
          this.store.setState({ selectedIndex: i })
          window.core?.shell?.refreshShellActions()
        },
        getCount: () => this.visibleActions.length,
      }),
      {
        id: 'power-run',
        key: 'Enter',
        label: selected ? this.label(selected) : t('actions.run'),
        hint: '↵',
        activeOn: () => !!selected && !requiresConfirm(selected) && idle(),
        handler: () => (selected ? this.run(selected) : undefined),
      },
      {
        id: 'power-run-confirm',
        key: 'Enter',
        label: selected ? this.label(selected) : '',
        hint: '↵',
        trigger: 'hold',
        activeOn: () => !!selected && requiresConfirm(selected) && idle(),
        handler: () => (selected ? this.run(selected) : undefined),
      },
    ]
  }
}
