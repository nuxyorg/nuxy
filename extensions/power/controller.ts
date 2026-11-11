import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { POWER_ACTIONS, requiresConfirm, type PowerAction } from './utils/commands.ts'
import { matchPowerActions } from './utils/match.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

export interface PowerState {
  query: string
  selectedIndex: number
  running: PowerAction | null
}

export class PowerController extends BaseExtensionController<PowerState> {
  constructor(onUpdate: () => void) {
    super(EXT_ID, { query: '', selectedIndex: 0, running: null }, onUpdate)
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
    this.store.setState({ query, selectedIndex: 0 })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const max = Math.max(0, this.visibleActions.length - 1)
    this.store.setState({ selectedIndex: Math.min(Math.max(raw, 0), max) })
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
      pairedKeyAction({
        id: 'power-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => count > 1,
        negative: () => this.setSelectedIndex((prev) => prev - 1),
        positive: () => this.setSelectedIndex((prev) => prev + 1),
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
        label: selected ? `${this.label(selected)} · ${t('actions.holdToConfirm')}` : '',
        hint: '↵',
        trigger: 'hold',
        holdCancelToast: t('actions.cancelled'),
        activeOn: () => !!selected && requiresConfirm(selected) && idle(),
        handler: () => (selected ? this.run(selected) : undefined),
      },
    ]
  }
}
