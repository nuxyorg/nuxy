import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { dualAxisKeyAction, pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import type {
  BrowseSectionId,
  EscapeForm,
  IdentifyGrapheme,
  PastePlan,
  PasteResult,
  SearchResponse,
  SkinTone,
  SymbolItem,
  SymbolSettings,
} from './types.ts'
import { DEFAULT_BROWSE_SECTION } from './utils/categories.ts'
import { codepointLabel, escapeForms } from './utils/escape.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DEFAULT_SETTINGS, normalizeSettings } from './utils/settings.ts'
import { nextTone } from './utils/skin-tone.ts'

/** Grid columns; ↑↓ move by one row. */
export const COLS = 8

export type SymbolsFocus = 'categories' | 'grid'

export interface SymbolsState {
  query: string
  settings: SymbolSettings
  response: SearchResponse | null
  selectedIndex: number
  /** The escape form ⇧Enter copies. */
  formIndex: number
  /** Why auto-paste cannot work here. */
  notice: string | null
  plan: PastePlan | null
  /** Sidebar category while the omnibar is empty. */
  browseSection: BrowseSectionId
  /** Categories list vs the emoji grid (browse mode only). */
  focus: SymbolsFocus
  /**
   * ArrowDown moved focus from the omnibar into the grid / categories (the
   * omnibar is disabled). False: no symbol is selected (list focus rule).
   */
  listFocused: boolean
}

export class SymbolsController extends BaseExtensionController<SymbolsState> {
  private connected = false
  private seq = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        settings: DEFAULT_SETTINGS,
        response: null,
        selectedIndex: 0,
        formIndex: 0,
        notice: null,
        plan: null,
        browseSection: DEFAULT_BROWSE_SECTION,
        // ↓ moves into the grid; ← on its column 0 goes to the categories.
        focus: 'grid',
        listFocused: false,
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
    const offSettings = window.core?.events?.on('extension-settings-updated', (detail) => {
      if (detail?.extId !== EXT_ID || !detail.values) return
      const prev = this.state.settings
      const next = normalizeSettings({ ...prev, ...detail.values })
      this.store.setState({ settings: next })
      if (
        next.skinTone !== prev.skinTone ||
        next.recentCount !== prev.recentCount ||
        next.searchLanguages !== prev.searchLanguages
      ) {
        void this.runQuery()
      }
    })
    if (offSettings) this.cleanups.push(offSettings)
    void this.load()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  private async load(): Promise<void> {
    try {
      const [settings, plan] = await Promise.all([
        invoke<SymbolSettings>('settings'),
        invoke<PastePlan>('pasteSupport'),
      ])
      if (!this.connected) return
      const merged = { ...DEFAULT_SETTINGS, ...(settings ?? {}) }
      this.store.setState({
        settings: merged,
        plan,
        notice:
          merged.autoPaste && plan?.blocker === 'gnome-wayland'
            ? this.blockerText(plan.blocker)
            : null,
      })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'load')
    }
    await this.runQuery()
  }

  protected onStoreChange(): void {
    window.core?.shell?.refreshShellActions?.()
    this.onUpdate()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    const searching = query.trim().length > 0
    // Typing returns focus to the omnibar: nothing stays selected.
    this.setListFocused(false)
    this.store.setState({
      query,
      selectedIndex: 0,
      formIndex: 0,
      focus: searching ? 'grid' : this.state.focus,
    })
    void this.runQuery()
  }

  /** Asks the backend; an answer to an older query is dropped. */
  private async runQuery(): Promise<void> {
    const mine = ++this.seq
    const q = this.state.query
    const payload = q.trim() ? { query: q } : { query: '', browse: this.state.browseSection }
    try {
      const response = await invoke<SearchResponse>('query', payload)
      if (!this.connected || mine !== this.seq) return
      const last = Math.max((response?.items.length ?? 0) - 1, 0)
      this.store.setState({
        response,
        selectedIndex: Math.min(this.state.selectedIndex, last),
        browseSection: response?.filter ?? this.state.browseSection,
      })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'query')
    }
  }

  private blockerText(blocker: string): string {
    return this.t.t(`paste.${blocker}`)
  }

  // ── Model ───────────────────────────────────────────────────────────────────

  get items(): SymbolItem[] {
    return this.state.response?.items ?? []
  }

  get categories() {
    return this.state.response?.categories ?? []
  }

  get showCategories(): boolean {
    const mode = this.state.response?.mode
    return mode === 'browse' || mode === 'search' || mode === 'badFilter'
  }

  /** The selected symbol: none while the omnibar has focus (list focus rule). */
  get selected(): SymbolItem | null {
    if (!this.state.listFocused) return null
    const items = this.items
    return items[Math.min(this.state.selectedIndex, items.length - 1)] ?? null
  }

  /** What Enter copies: the selected symbol, or the first result of a typed search. */
  get target(): SymbolItem | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.items[0] ?? null) : null
  }

  /** Identify mode: the selected grapheme's code points. */
  get grapheme(): IdentifyGrapheme | null {
    const r = this.state.response
    if (r?.mode !== 'identify' || !this.state.listFocused) return null
    return r.identify[Math.min(this.state.selectedIndex, r.identify.length - 1)] ?? null
  }

  get forms(): EscapeForm[] {
    const g = this.grapheme
    if (g) return g.forms
    const item = this.selected
    if (!item) return []
    const first = item.base.codePointAt(0)
    return escapeForms(item.char, {
      name: (cp) => (cp === first && item.uname ? item.uname : null),
      entity: () => item.entity,
    })
  }

  get formIndex(): number {
    return Math.min(this.state.formIndex, Math.max(this.forms.length - 1, 0))
  }

  get categoryIndex(): number {
    const cats = this.categories
    const i = cats.findIndex((c) => c.id === this.state.browseSection)
    return i >= 0 ? i : 0
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** Move focus between the omnibar and the grid / categories. */
  setListFocused(focused: boolean): void {
    if (focused === this.state.listFocused) return
    window.core?.shell?.controlOmniBar?.(focused ? 'hide' : 'show')
    this.store.setState({ listFocused: focused })
  }

  select(index: number): void {
    const max = Math.max(this.items.length - 1, 0)
    const next = Math.min(Math.max(index, 0), max)
    this.setListFocused(true)
    if (next !== this.state.selectedIndex || this.state.focus !== 'grid') {
      this.store.setState({ selectedIndex: next, focus: 'grid', formIndex: 0 })
    }
  }

  /** Grid arrows; ↑ on the first row hands focus back to the omnibar. */
  move(delta: number): void {
    if (this.state.selectedIndex + delta < 0 && delta <= -COLS) {
      this.setListFocused(false)
      return
    }
    this.select(this.state.selectedIndex + delta)
  }

  /** ↓ from the omnibar: the grid's first symbol (or the categories while browsing them). */
  enterList(): void {
    if (this.state.focus === 'grid') this.store.setState({ selectedIndex: 0, formIndex: 0 })
    this.setListFocused(true)
  }

  moveForm(delta: number): void {
    const max = Math.max(this.forms.length - 1, 0)
    const next = Math.min(Math.max(this.formIndex + delta, 0), max)
    if (next !== this.state.formIndex) this.store.setState({ formIndex: next })
  }

  selectCategory(index: number): void {
    const cats = this.categories
    if (cats.length === 0) return
    const next = Math.min(Math.max(index, 0), cats.length - 1)
    const section = cats[next]!.id
    this.setListFocused(true)
    if (section === this.state.browseSection && this.state.focus === 'categories') return
    this.store.setState({
      browseSection: section,
      focus: 'categories',
      selectedIndex: 0,
      formIndex: 0,
    })
    if (!this.state.query.trim()) void this.runQuery()
  }

  moveCategory(delta: number): void {
    if (delta < 0 && this.categoryIndex === 0) {
      this.setListFocused(false)
      return
    }
    this.selectCategory(this.categoryIndex + delta)
  }

  enterGrid(): void {
    if (this.items.length === 0) return
    this.store.setState({ focus: 'grid' })
  }

  focusCategories(): void {
    if (!this.showCategories || this.state.query.trim()) return
    this.store.setState({ focus: 'categories' })
  }

  /** ← on the left column of the grid returns to the category list. */
  moveLeft(): void {
    if (
      this.state.focus === 'grid' &&
      !this.state.query.trim() &&
      this.state.selectedIndex % COLS === 0 &&
      this.showCategories
    ) {
      this.focusCategories()
      return
    }
    this.move(-1)
  }

  private async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('toast.copied', { char: text }))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  /** Enter: copy (and remember) the character; with auto-paste, type it into the previous window. */
  async choose(): Promise<void> {
    if (this.state.listFocused && this.state.focus === 'categories' && !this.state.query.trim()) {
      this.enterGrid()
      return
    }
    const item = this.target
    if (!item) return
    let res: { copied: boolean; paste: boolean } | null = null
    try {
      res = await invoke<{ copied: boolean; paste: boolean }>('choose', { char: item.char })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'choose')
    }
    if (!res?.copied) return
    if (!res.paste) {
      window.UI?.toast?.(this.t.t('toast.copied', { char: item.char }))
      return
    }
    window.core?.window?.hide?.()
    let result: PasteResult | null = null
    try {
      result = await invoke<PasteResult>('paste', { char: item.char })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'paste')
    }
    if (!this.connected) return
    if (result?.status === 'unsupported') {
      this.store.setState({ notice: this.blockerText(result.blocker) })
    }
  }

  async copyForm(): Promise<void> {
    const form = this.forms[this.formIndex]
    if (form) await this.copyText(form.value)
  }

  async copyCodepoint(): Promise<void> {
    const item = this.selected
    if (item) await this.copyText(codepointLabel(item.char))
  }

  canTone(): boolean {
    return !!this.selected?.tone
  }

  /** Tab: the next skin tone, saved as the setting, then search again. */
  async cycleTone(): Promise<void> {
    if (!this.canTone()) return
    const tone = nextTone(this.state.settings.skinTone)
    try {
      const res = await invoke<{ tone: SkinTone }>('setTone', { tone })
      this.store.setState({ settings: { ...this.state.settings, skinTone: res?.tone ?? tone } })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'setTone')
      return
    }
    await this.runQuery()
  }

  async toggleFavourite(): Promise<void> {
    const item = this.selected
    if (!item) return
    try {
      await invoke('toggleFavourite', { char: item.char })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'toggleFavourite')
      return
    }
    await this.runQuery()
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const has = () => this.selected !== null
    const favourite = this.selected?.favourite ?? false
    const focused = () => this.state.listFocused
    const browsing = () => !this.state.query.trim() && this.showCategories
    const onCats = () => focused() && browsing() && this.state.focus === 'categories'
    const onGrid = () => focused() && (this.state.focus === 'grid' || !!this.state.query.trim())
    const canEnter = () =>
      (this.state.focus === 'categories' && browsing()) || this.items.length > 0

    return [
      pairedKeyAction({
        id: 'symbols-enter-list',
        label: t('actions.navigate'),
        activeOn: () => !focused() && canEnter(),
        negative: () => {},
        positive: () => this.enterList(),
      }),
      {
        id: 'symbols-copy',
        key: 'Enter',
        label: onCats()
          ? t('actions.openCategory')
          : this.state.settings.autoPaste
            ? t('actions.paste')
            : t('actions.copy'),
        hint: '↵',
        activeOn: () => onCats() || this.target !== null,
        handler: () => void this.choose(),
      },
      {
        id: 'symbols-copy-form',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.copyForm'),
        hint: ['⇧', '↵'],
        activeOn: () => onGrid() && has(),
        handler: () => void this.copyForm(),
      },
      pairedKeyAction({
        id: 'symbols-categories',
        label: t('actions.categories'),
        axis: 'vertical',
        activeOn: onCats,
        negative: () => this.moveCategory(-1),
        positive: () => this.moveCategory(1),
      }),
      {
        id: 'symbols-enter-grid',
        key: 'ArrowRight',
        label: t('actions.openCategory'),
        hint: '→',
        activeOn: onCats,
        allowRepeat: false,
        handler: () => this.enterGrid(),
      },
      dualAxisKeyAction({
        id: 'symbols-navigate',
        label: t('actions.navigate'),
        activeOn: onGrid,
        up: () => this.move(-COLS),
        down: () => this.move(COLS),
        left: () => this.moveLeft(),
        right: () => this.move(1),
      }),
      pairedKeyAction({
        id: 'symbols-form',
        label: t('actions.form'),
        modifiers: ['ctrl'],
        axis: 'vertical',
        activeOn: () => onGrid() && has(),
        negative: () => this.moveForm(-1),
        positive: () => this.moveForm(1),
      }),
      {
        id: 'symbols-tone',
        key: 'Tab',
        label: t('actions.tone'),
        hint: '⇥',
        activeOn: () => onGrid() && this.canTone(),
        handler: () => void this.cycleTone(),
      },
      {
        id: 'symbols-copy-codepoint',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyCodepoint'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: has(),
        activeOn: () => onGrid() && has(),
        handler: () => void this.copyCodepoint(),
      },
      {
        id: 'symbols-favourite',
        key: 'f',
        modifiers: ['ctrl'],
        label: favourite ? t('actions.unfavourite') : t('actions.favourite'),
        hint: ['⌃', 'F'],
        section: 'actions',
        showInMenu: has(),
        activeOn: () => onGrid() && has(),
        handler: () => void this.toggleFavourite(),
      },
    ]
  }
}
