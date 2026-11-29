import type { QueryAttachment, ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type {
  Color,
  ColorQuery,
  ColorSettings,
  PaletteColor,
  PaletteResult,
  PickResult,
  StoredColors,
  ThemeToken,
} from './types.ts'
import { formatColor } from './utils/format.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { gradient } from './utils/palette.ts'
import { parseQuery, splitPair } from './utils/parse.ts'
import { buildRows, SECTION_ORDER, type Row } from './utils/rows.ts'
import { DEFAULT_SETTINGS } from './utils/settings.ts'
import { themeTokens } from './utils/theme.ts'

export type { Row }

export interface ColorToolState {
  query: string
  settings: ColorSettings
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  recents: string[]
  favourites: string[]
  /** Palette of the omnibar's image attachment; null without one. */
  image: PaletteColor[] | null
  imageStatus: 'none' | 'loading' | 'ok' | 'failed'
  tokens: ThemeToken[]
  /** One-line message (a missing picker, a failed image). */
  notice: string | null
}

const HEX_PATH = /^#?([0-9a-f]{6}(?:[0-9a-f]{2})?)$/i

export class ColorToolController extends BaseExtensionController<ColorToolState> {
  private connected = false
  private cache: { key: string; parsed: ColorQuery; rows: Row[] } | null = null
  private imagePath: string | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        settings: DEFAULT_SETTINGS,
        selectedIndex: OMNIBAR_INDEX,
        recents: [],
        favourites: [],
        image: null,
        imageStatus: 'none',
        tokens: [],
        notice: null,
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
    this.store.setState({ tokens: this.readTokens() })
    void this.load()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  private readTokens(): ThemeToken[] {
    try {
      const style = getComputedStyle(document.documentElement)
      return themeTokens((name) => style.getPropertyValue(name))
    } catch {
      return []
    }
  }

  private async load(): Promise<void> {
    try {
      const [settings, colors] = await Promise.all([
        invoke<ColorSettings>('settings'),
        invoke<StoredColors>('colors'),
      ])
      if (!this.connected) return
      this.store.setState({
        settings: { ...DEFAULT_SETTINGS, ...(settings ?? {}) },
        recents: colors?.recents ?? [],
        favourites: colors?.favourites ?? [],
      })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'load')
    }
  }

  protected onStoreChange(): void {
    window.core?.shell?.refreshShellActions?.()
    this.onUpdate()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({
      query,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      notice: null,
    })
  }

  /** `nuxy://com.nuxy.color-tool/ff8800` only fills the omnibar with `#ff8800`. */
  applyDeeplink(committed: string): void {
    const m = HEX_PATH.exec((committed ?? '').trim().replace(/^\/+|\/+$/g, ''))
    if (!m) return
    this.setOmnibar(`#${m[1].toLowerCase()}`)
  }

  setAttachments(list: QueryAttachment[]): void {
    const image = list.find((a) => a?.kind === 'image')
    const path = image?.path ?? null
    if (path === this.imagePath) return
    this.imagePath = path
    if (!path) {
      this.store.setState({ image: null, imageStatus: 'none' })
      return
    }
    this.store.setState({ imageStatus: 'loading' })
    void (async () => {
      let result: PaletteResult | null = null
      try {
        result = await invoke<PaletteResult>('palette', { path })
      } catch (err) {
        logCaughtError(EXT_ID, err, 'palette')
      }
      if (!this.connected || this.imagePath !== path) return
      if (result?.status === 'ok') {
        this.store.setState({
          image: result.colors,
          imageStatus: 'ok',
          selectedIndex: releaseListFocus(this.state.selectedIndex),
        })
      } else {
        this.store.setState({
          image: null,
          imageStatus: 'failed',
          notice:
            result?.status === 'missing'
              ? this.t.t('image.required', { ...result.missing })
              : this.t.t('image.failed'),
        })
      }
    })()
  }

  // ── Model ───────────────────────────────────────────────────────────────────

  private model(): { parsed: ColorQuery; rows: Row[] } {
    const s = this.state
    const key = JSON.stringify([
      s.query,
      s.settings,
      s.recents,
      s.favourites,
      s.image,
      s.tokens.map((x) => x.value),
      this.t.locale,
      this.t.t('section.formats'),
    ])
    if (this.cache?.key === key) return this.cache
    const parsed = parseQuery(s.query, s.settings)
    const rows = buildRows(parsed, {
      t: (k, v, c) => this.t.t(k, v, c),
      settings: s.settings,
      recents: s.recents,
      favourites: s.favourites,
      image: s.image,
      tokens: s.tokens,
    })
    this.cache = { key, parsed, rows }
    return this.cache
  }

  get parsed(): ColorQuery {
    return this.model().parsed
  }

  get rows(): Row[] {
    return this.model().rows
  }

  get selected(): Row | null {
    const rows = this.rows
    if (this.state.selectedIndex < 0) return null
    return rows[Math.min(this.state.selectedIndex, rows.length - 1)] ?? null
  }

  /** The row Enter copies: the selected one, or the first row of a typed color. */
  get target(): Row | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.rows[0] ?? null) : null
  }

  /** The color being inspected: the query's color, or the selected history row. */
  get current(): Color | null {
    const q = this.parsed
    if (q.kind === 'color') return q.color
    if (q.kind === 'pair') return q.fg
    if (q.kind === 'empty') return this.selected?.color ?? null
    return null
  }

  private hexOf(c: Color): string {
    return formatColor(c, 'hex')
  }

  get isFavourite(): boolean {
    const c = this.current
    return !!c && this.state.favourites.includes(this.hexOf(c))
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** Select a row (a click); leaving the omnibar disables it (list focus rule). */
  select(index: number): void {
    const prev = this.state.selectedIndex
    const next = Math.min(Math.max(index, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    if (next !== prev) this.store.setState({ selectedIndex: next })
  }

  /** Tab / ⇧Tab: first row of the next / previous section. */
  jumpSection(dir: 1 | -1): void {
    const rows = this.rows
    const current = this.selected?.section
    if (!current) return
    const sections = SECTION_ORDER.filter((s) => rows.some((r) => r.section === s))
    const i = sections.indexOf(current)
    const target = sections[(i + dir + sections.length) % sections.length]
    this.store.setState({ selectedIndex: rows.findIndex((r) => r.section === target) })
  }

  private setOmnibar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('actions.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  /** Enter: copy the selected value; the inspected color becomes a recent. */
  async primary(): Promise<void> {
    const row = this.target
    if (!row) return
    await this.copy(row.value)
    const c = this.current
    if (c && this.state.query.trim()) {
      const hex = this.hexOf(c)
      void invoke('addRecent', { hex }).catch((err) => logCaughtError(EXT_ID, err, 'addRecent'))
      if (!this.state.recents.includes(hex)) {
        this.store.setState({ recents: [hex, ...this.state.recents].slice(0, 12) })
      }
    }
  }

  canUse(): boolean {
    const row = this.selected
    return !!row?.use && !!row.color
  }

  /** ⇧Enter: the selected color becomes the query (keeping the background of a pair). */
  use(): void {
    const row = this.selected
    if (!row?.use || !row.color) return
    const hex = formatColor(row.color, 'hex', { hexCase: this.state.settings.hexCase })
    const pair = this.parsed.kind === 'pair' ? splitPair(this.state.query) : null
    this.setOmnibar(pair ? `${hex} on ${pair[1]}` : hex)
  }

  isPair(): boolean {
    return this.parsed.kind === 'pair'
  }

  /** Ctrl+X: `a on b` → `b on a`. */
  swap(): void {
    const pair = this.isPair() ? splitPair(this.state.query) : null
    if (pair) this.setOmnibar(`${pair[1]} on ${pair[0]}`)
  }

  async copyGradient(): Promise<void> {
    const q = this.parsed
    if (q.kind !== 'pair') return
    await this.copy(gradient(q.fg, q.bg, { hexCase: this.state.settings.hexCase }))
  }

  async toggleFavourite(): Promise<void> {
    const c = this.current
    if (!c) return
    const hex = this.hexOf(c)
    try {
      const res = await invoke<{ favourite: boolean }>('toggleFavourite', { hex })
      const rest = this.state.favourites.filter((h) => h !== hex)
      this.store.setState({ favourites: res?.favourite ? [hex, ...rest] : rest })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'toggleFavourite')
    }
  }

  /**
   * Ctrl+P: hide Nuxy, let the user click a pixel, come back through an internal deeplink
   * (the window has no "show" call) with the color in the omnibar.
   */
  async pick(): Promise<void> {
    window.core?.window?.hide?.()
    let result: PickResult
    try {
      result = await invoke<PickResult>('pick', {})
      while (result?.status === 'pending') result = await invoke<PickResult>('pick', { poll: true })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'pick')
      result = { status: 'failed', message: String(err) }
    }
    const dispatch = window.core?.deeplink?.dispatch
    if (result?.status === 'ok') {
      await dispatch?.(`nuxy://${EXT_ID}/${result.hex.slice(1)}`)
      this.setOmnibar(result.hex)
      return
    }
    await dispatch?.(`nuxy://${EXT_ID}`)
    if (!this.connected) return
    if (result?.status === 'missing') {
      const programs = result.missing.map((m) => `${m.program} (${m.pkg})`).join(', ')
      this.store.setState({ notice: this.t.t('pick.required', { programs }) })
    } else if (result?.status === 'failed') {
      this.store.setState({ notice: this.t.t('pick.failed', { message: result.message }) })
    }
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const hasRow = () => this.selected !== null
    const hasRows = () => this.rows.length > 0
    const hasColor = () => this.current !== null
    return [
      {
        id: 'color-tool-copy',
        key: 'Enter',
        label: t('actions.copy'),
        hint: '↵',
        activeOn: () => this.target !== null,
        handler: () => void this.primary(),
      },
      {
        id: 'color-tool-use',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.use'),
        hint: ['⇧', '↵'],
        activeOn: () => this.canUse(),
        handler: () => this.use(),
      },
      listNavKeyAction({
        id: 'color-tool-navigate',
        label: t('actions.navigate'),
        activeOn: hasRows,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.store.setState({ selectedIndex: i }),
        getCount: () => this.rows.length,
      }),
      {
        id: 'color-tool-next-section',
        key: 'Tab',
        label: t('actions.nextSection'),
        hint: '⇥',
        activeOn: hasRow,
        handler: () => this.jumpSection(1),
      },
      {
        id: 'color-tool-prev-section',
        key: 'Tab',
        modifiers: ['shift'],
        label: t('actions.prevSection'),
        hint: ['⇧', '⇥'],
        activeOn: hasRow,
        handler: () => this.jumpSection(-1),
      },
      {
        id: 'color-tool-pick',
        key: 'p',
        modifiers: ['ctrl'],
        label: t('actions.pick'),
        hint: ['⌃', 'P'],
        section: 'actions',
        showInMenu: true,
        handler: () => void this.pick(),
      },
      {
        id: 'color-tool-favourite',
        key: 's',
        modifiers: ['ctrl'],
        label: this.isFavourite ? t('actions.unfavourite') : t('actions.favourite'),
        hint: ['⌃', 'S'],
        section: 'actions',
        showInMenu: hasColor(),
        activeOn: hasColor,
        handler: () => void this.toggleFavourite(),
      },
      {
        id: 'color-tool-swap',
        key: 'x',
        modifiers: ['ctrl'],
        label: t('actions.swap'),
        hint: ['⌃', 'X'],
        section: 'actions',
        showInMenu: this.isPair(),
        activeOn: () => this.isPair(),
        handler: () => this.swap(),
      },
      {
        id: 'color-tool-gradient',
        key: 'g',
        modifiers: ['ctrl', 'shift'],
        label: t('actions.gradient'),
        hint: ['⌃', '⇧', 'G'],
        section: 'actions',
        showInMenu: this.isPair(),
        activeOn: () => this.isPair(),
        handler: () => void this.copyGradient(),
      },
    ]
  }
}
