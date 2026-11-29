// cspell:words convs
import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type {
  ChainStep,
  Conversion,
  ConversionContext,
  DevSettings,
  KindId,
  ResultLanguage,
} from './types.ts'
import { detect, getKind } from './utils/detect.ts'
import {
  crumbs,
  inputLabels,
  omnibarText,
  popStep,
  pushStep,
  resolveInput,
  type PendingInput,
} from './utils/chain.ts'
import { DEFAULT_SETTINGS } from './utils/settings.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

/** Inputs over this are not converted while typing; a row offers "Convert". */
export const LARGE_INPUT = 1024 * 1024
/** List previews are cut to this many characters. */
const PREVIEW_MAX = 120

export interface DevToolkitState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  query: string
  settings: DevSettings
  chain: ChainStep[]
  pending: PendingInput | null
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /** Bumped by Ctrl+G: generated values are made again. */
  generation: number
  /** The user asked to convert an input over `LARGE_INPUT`. */
  convertLarge: boolean
  /** Bumped when an expensive value finishes. */
  computed: number
}

export interface Row {
  /** `kind:id`, or `large`. */
  key: string
  kind: KindId
  kindLabel: string
  label: string
  /** First row of its kind's section. */
  first: boolean
  /** One-line preview; null until an expensive value is computed. */
  preview: string | null
  tone?: 'warning' | 'error'
  conv: Conversion | null
}

export interface Detail {
  label: string
  text: string
  language: ResultLanguage
  pending: boolean
}

interface Model {
  input: string
  query: string
  pending: PendingInput | null
  generation: number
  convertLarge: boolean
  settings: DevSettings
  i18n: string
  rows: Row[]
  values: Map<string, string>
}

function preview(text: string): string {
  const line = text.replace(/\s*\n\s*/g, ' ').trim()
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX)}…` : line
}

function sizeText(chars: number): string {
  return `${(chars / (1024 * 1024)).toFixed(1)} MB`
}

export class DevToolkitController extends BaseExtensionController<DevToolkitState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private model: Model | null = null
  /** Expensive values in flight or done, for the current model. */
  private running = new Set<string>()
  private connected = false

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        settings: DEFAULT_SETTINGS,
        chain: [],
        pending: null,
        selectedIndex: OMNIBAR_INDEX,
        generation: 0,
        convertLarge: false,
        computed: 0,
        detailFocused: false,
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
    // Another row, query or chain step: the detail starts at the top, focus back on the list.
    this.cleanups.push(
      this.detailPanel.follow(this.store, (s) => `${s.selectedIndex}|${s.query}|${s.chain.length}`)
    )
    void this.loadSettings()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
    this.model = null
  }

  private async loadSettings(): Promise<void> {
    try {
      const settings = await invoke<DevSettings>('settings')
      if (this.connected && settings)
        this.store.setState({ settings: { ...DEFAULT_SETTINGS, ...settings } })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'settings')
    }
  }

  protected onStoreChange(): void {
    window.core?.shell?.refreshShellActions?.()
    this.ensureSelectedValue()
    this.onUpdate()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({
      query,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      convertLarge: false,
    })
  }

  // ── Model ───────────────────────────────────────────────────────────────────

  get locale(): string {
    return this.t.locale || 'en'
  }

  /** The text being converted (the full chained value while the omnibar shows it). */
  get input(): string {
    return resolveInput(this.state.query, this.state.pending).trim()
  }

  private context(): ConversionContext {
    return {
      t: (key, vars, count) => this.t.t(key, vars, count),
      locale: this.locale,
      now: Date.now(),
      settings: this.state.settings,
    }
  }

  private current(): Model {
    const s = this.state
    const i18n = `${this.locale}:${this.t.t('kind.text')}`
    const m = this.model
    if (
      m &&
      m.query === s.query &&
      m.pending === s.pending &&
      m.generation === s.generation &&
      m.convertLarge === s.convertLarge &&
      m.settings === s.settings &&
      m.i18n === i18n
    ) {
      return m
    }
    this.running.clear()
    const input = this.input
    const values = new Map<string, string>()
    this.model = {
      input,
      query: s.query,
      pending: s.pending,
      generation: s.generation,
      convertLarge: s.convertLarge,
      settings: s.settings,
      i18n,
      rows: this.buildRows(input, values),
      values,
    }
    return this.model
  }

  private buildRows(input: string, values: Map<string, string>): Row[] {
    const t = this.t.t
    if (input.length > LARGE_INPUT && !this.state.convertLarge) {
      return [
        {
          key: 'large',
          kind: 'text',
          kindLabel: '',
          label: t('large.label', { size: sizeText(input.length) }),
          first: true,
          preview: null,
          conv: null,
        },
      ]
    }
    const ctx = this.context()
    const rows: Row[] = []
    for (const { kind } of detect(input)) {
      const convs = getKind(kind)?.conversions(input, ctx) ?? []
      const kindLabel = t(`kind.${kind}`)
      convs.forEach((conv, i) => {
        const key = `${kind}:${conv.id}`
        let text: string | null = null
        if (!conv.expensive) {
          try {
            const result = conv.run()
            if (typeof result === 'string') {
              text = result
              values.set(key, result)
            } else {
              void result.catch(() => undefined)
            }
          } catch (err) {
            text = err instanceof Error ? err.message : String(err)
            values.set(key, text)
          }
        }
        rows.push({
          key,
          kind,
          kindLabel,
          label: conv.label,
          first: i === 0,
          preview: text === null ? null : preview(text),
          tone: conv.tone,
          conv,
        })
      })
    }
    return rows
  }

  get rows(): Row[] {
    return this.current().rows
  }

  get selected(): Row | null {
    const rows = this.rows
    if (this.state.selectedIndex < 0) return null
    return rows[Math.min(this.state.selectedIndex, rows.length - 1)] ?? null
  }

  /** The row Enter acts on: the selected one, or the first result of the typed input. */
  get target(): Row | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.rows[0] ?? null) : null
  }

  get crumbs(): string[] {
    return crumbs(this.state.chain, inputLabels(this.input, this.t.t))
  }

  /** Starts computing the selected expensive value, once. */
  private ensureSelectedValue(): void {
    if (!this.connected) return
    const model = this.current()
    const row = this.selected
    if (!row?.conv || model.values.has(row.key) || this.running.has(row.key)) return
    this.running.add(row.key)
    const conv = row.conv
    void (async () => {
      let text: string
      try {
        text = await conv.run()
      } catch (err) {
        text = this.t.t('detail.error', {
          message: err instanceof Error ? err.message : String(err),
        })
      }
      if (this.model !== model) return
      model.values.set(row.key, text)
      row.preview = preview(text)
      this.store.setState({ computed: this.state.computed + 1 })
    })()
  }

  get detail(): Detail | null {
    const row = this.selected
    if (!row) return null
    if (!row.conv) {
      return { label: row.label, text: this.t.t('large.detail'), language: 'text', pending: false }
    }
    const value = this.current().values.get(row.key)
    return {
      label: `${row.kindLabel} · ${row.label}`,
      text: value ?? this.t.t('detail.computing'),
      language: row.conv.language ?? 'text',
      pending: value === undefined,
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** Select a row (a click); leaving the omnibar disables it (list focus rule). */
  select(index: number): void {
    const prev = this.state.selectedIndex
    const next = Math.min(Math.max(index, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    if (next !== prev) this.store.setState({ selectedIndex: next })
  }

  private async valueOf(row: Row): Promise<string | null> {
    if (!row.conv) return null
    const model = this.current()
    const cached = model.values.get(row.key)
    if (cached !== undefined) return cached
    try {
      const text = await row.conv.run()
      model.values.set(row.key, text)
      return text
    } catch (err) {
      logCaughtError(EXT_ID, err, row.key)
      return null
    }
  }

  private openTool(toolId: string, query: string): void {
    window.core?.shell?.openTool?.(toolId, query)
  }

  /** Enter: copy the result, open the hand-over tool, or convert a large input. */
  async primary(): Promise<void> {
    const row = this.target
    if (!row) return
    if (row.key === 'large') {
      this.store.setState({
        convertLarge: true,
        selectedIndex: releaseListFocus(this.state.selectedIndex),
      })
      return
    }
    if (row.conv?.open) {
      this.openTool(row.conv.open.toolId, row.conv.open.query)
      return
    }
    const text = await this.valueOf(row)
    if (!text) {
      window.UI?.toast?.(this.t.t('actions.nothingToCopy'))
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('actions.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  private setOmnibar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private canChain(): boolean {
    const row = this.target
    return !!row?.conv && !row.tone && !row.conv.open
  }

  /** ⇧Enter: the selected result becomes the next input. */
  async chain(): Promise<void> {
    const row = this.target
    if (!row || !this.canChain()) return
    const input = this.input
    const text = await this.valueOf(row)
    if (!text) return
    const shown = omnibarText(text)
    this.store.setState({
      chain: pushStep(this.state.chain, input, inputLabels(input, this.t.t)),
      pending: shown === text ? null : { shown, full: text },
      selectedIndex: releaseListFocus(this.state.selectedIndex),
    })
    this.setOmnibar(shown)
  }

  /** Backspace on the empty omnibar: back one chain step. */
  back(): void {
    const prev = popStep(this.state.chain)
    if (!prev) return
    const shown = omnibarText(prev.input)
    this.store.setState({
      chain: prev.chain,
      pending: shown === prev.input ? null : { shown, full: prev.input },
      selectedIndex: releaseListFocus(this.state.selectedIndex),
    })
    this.setOmnibar(shown)
  }

  regenerate(): void {
    this.store.setState({ generation: this.state.generation + 1 })
  }

  private swapTarget(): number {
    const reverse = this.selected?.conv?.reverse
    return reverse ? this.rows.findIndex((r) => r.key === reverse) : -1
  }

  swap(): void {
    const target = this.swapTarget()
    if (target >= 0) this.store.setState({ selectedIndex: target })
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const row = this.target
    const primaryLabel =
      row?.key === 'large'
        ? t('actions.convert')
        : row?.conv?.open
          ? t('actions.open')
          : t('actions.copy')
    const isGenerated = () => this.target?.kind === 'generate'

    return [
      {
        id: 'dev-toolkit-copy',
        key: 'Enter',
        label: primaryLabel,
        hint: '↵',
        activeOn: () => this.target !== null,
        handler: () => void this.primary(),
      },
      {
        id: 'dev-toolkit-chain',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.chain'),
        hint: ['⇧', '↵'],
        activeOn: () => this.canChain(),
        handler: () => void this.chain(),
      },
      listNavKeyAction({
        id: 'dev-toolkit-navigate',
        label: t('actions.navigate'),
        activeOn: () => this.rows.length > 0 && !this.state.detailFocused,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.store.setState({ selectedIndex: i }),
        getCount: () => this.rows.length,
      }),
      ...this.detailPanel.actions(
        'dev-toolkit',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selected?.label ?? ''],
        },
        // Enter already copies / opens the value: only → enters the panel.
        { focusable: true, enabled: () => this.selected !== null, enterFocuses: false }
      ),
      {
        id: 'dev-toolkit-back',
        key: 'Backspace',
        label: t('actions.back'),
        hint: '⌫',
        activeOn: () => this.state.chain.length > 0 && this.state.query === '',
        handler: () => this.back(),
      },
      {
        id: 'dev-toolkit-regenerate',
        key: 'g',
        modifiers: ['ctrl'],
        label: t('actions.regenerate'),
        hint: ['⌃', 'G'],
        section: 'actions',
        showInMenu: isGenerated(),
        activeOn: isGenerated,
        handler: () => this.regenerate(),
      },
      {
        id: 'dev-toolkit-swap',
        key: 's',
        modifiers: ['ctrl'],
        label: t('actions.swap'),
        hint: ['⌃', 'S'],
        section: 'actions',
        showInMenu: this.swapTarget() >= 0,
        activeOn: () => this.swapTarget() >= 0,
        handler: () => this.swap(),
      },
    ]
  }
}
