import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { OMNIBAR_INDEX, bindListFocus, nextListIndex } from '../ui-default/src/hooks/list-focus.ts'
import {
  CODE_LANGUAGES,
  FLAVOURS,
  PANELS,
  type CodeLanguage,
  type LibraryEntry,
  type Panel,
  type ParsedQuery,
  type RegexSettings,
  type ReplaceResult,
  type RunOutcome,
} from './types.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DEFAULT_SETTINGS } from './utils/settings.ts'
import { formatQuery, parseQuery, withFlavour } from './utils/parse-query.ts'
import { parsePattern, type ParseResult } from './utils/tokenize.ts'
import { explain, type ExplainLine } from './utils/explain.ts'
import { checkRedos, type RedosResult } from './utils/redos.ts'
import { flavourNotes, type FlavourNote } from './utils/flavour-notes.ts'
import { patternLiteral, toCode } from './utils/to-code.ts'
import { Matcher, browserWorkerFactory, type WorkerFactory } from './utils/matcher.ts'
import {
  countLines,
  fromOmnibar,
  highlightLines,
  lineCol,
  toOmnibar,
  visibleWhitespace,
  visibleWindow,
  type HighlightLine,
} from './utils/text.ts'
import { LIBRARY, entryQuery, entryText, filterLibrary } from './utils/library.ts'

/** Matching starts once typing pauses this long. */
export const DEBOUNCE_MS = 60
/** At most this many matches are collected. */
export const MATCH_LIMIT = 10_000
/** Lines of test text rendered around the selected match. */
export const VISIBLE_LINES = 300
/** Match rows rendered around the selected one. */
const VISIBLE_ROWS = 200

export interface RegexState {
  query: string
  /** The pattern query, kept while the omnibar edits the text or searches the library. */
  savedQuery: string
  text: string
  /** Ctrl+E: the omnibar edits the test text. */
  editing: boolean
  /** Ctrl+L: the omnibar filters the pattern library. */
  library: boolean
  /** Library row; `-1`: the omnibar has focus (list focus rule). */
  librarySelected: number
  panel: Panel
  /** Match row; `-1`: the omnibar has focus and no match is selected (list focus rule). */
  selected: number
  codeLanguage: CodeLanguage
  settings: RegexSettings
  recents: string[]
  outcome: RunOutcome | null
  running: boolean
}

export interface MatchRow {
  index: number
  position: string
  text: string
  groups: Array<{ label: string; value: string | null }>
}

export interface LibraryRow {
  key: string
  label: string
  meta: string
  section: string
  entry: LibraryEntry | null
  recent: string | null
}

export interface RegexControllerOptions {
  /** Defaults to blob-URL Web Workers; null forces the main-thread fallback. */
  workerFactory?: WorkerFactory | null
}

interface Analysis {
  key: string
  parsed: ParsedQuery
  tokens: ParseResult
  redos: RedosResult
  notes: FlavourNote[]
}

export class RegexTesterController extends BaseExtensionController<RegexState> {
  private readonly matcher: Matcher
  private connected = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private runSeq = 0
  private analysis: Analysis | null = null

  constructor(onUpdate: () => void, opts: RegexControllerOptions = {}) {
    super(
      EXT_ID,
      {
        query: '',
        savedQuery: '',
        text: '',
        editing: false,
        library: false,
        librarySelected: OMNIBAR_INDEX,
        panel: 'matches',
        selected: OMNIBAR_INDEX,
        codeLanguage: DEFAULT_SETTINGS.codeLanguage,
        settings: DEFAULT_SETTINGS,
        recents: [],
        outcome: null,
        running: false,
      },
      onUpdate
    )
    this.matcher = new Matcher(
      opts.workerFactory === undefined ? browserWorkerFactory() : opts.workerFactory
    )
  }

  syncSearchPlaceholder(): void {
    const key = this.state.editing
      ? 'search.editing'
      : this.state.library
        ? 'search.library'
        : 'search.placeholder'
    setToolSearchPlaceholder(this.t.t, key)
  }

  connect(): void {
    this.connected = true
    // List focus rule: a selected match / library row disables the omnibar, -1 gives it back.
    this.cleanups.push(
      bindListFocus(this.store, (s) => (s.library ? s.librarySelected : s.selected))
    )
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.load()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.matcher.dispose()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  private async load(): Promise<void> {
    const [settings, text, recents] = await Promise.all([
      invoke<RegexSettings>('settings').catch(
        (err) => (logCaughtError(EXT_ID, err, 'settings'), null)
      ),
      invoke<string>('clipboardText').catch(
        (err) => (logCaughtError(EXT_ID, err, 'clipboard'), '')
      ),
      invoke<string[]>('recents').catch(() => []),
    ])
    if (!this.connected) return
    const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) }
    this.store.setState({
      settings: s,
      codeLanguage: s.codeLanguage,
      text: typeof text === 'string' ? text : '',
      recents: Array.isArray(recents) ? recents : [],
    })
    this.schedule()
  }

  protected onStoreChange(): void {
    window.core?.shell?.refreshShellActions?.()
    this.onUpdate()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    if (this.state.editing) {
      this.store.setState({ query, text: fromOmnibar(query), selected: OMNIBAR_INDEX })
      this.schedule()
      return
    }
    if (this.state.library) {
      this.store.setState({ query, librarySelected: OMNIBAR_INDEX })
      return
    }
    this.store.setState({ query, selected: OMNIBAR_INDEX })
    this.schedule()
  }

  setPanel(panel: Panel): void {
    this.store.setState({ panel })
  }

  // ── Analysis ──────────────────────────────────────────────────────────────

  /** The pattern query (the saved one while the omnibar shows something else). */
  get patternQuery(): string {
    return this.state.editing || this.state.library ? this.state.savedQuery : this.state.query
  }

  private analyse(): Analysis {
    const s = this.state.settings
    const key = `${this.patternQuery}\u0000${s.defaultFlags}\u0000${s.defaultFlavour}`
    if (this.analysis?.key === key) return this.analysis
    const parsed = parseQuery(this.patternQuery, {
      flags: s.defaultFlags,
      flavour: s.defaultFlavour,
    })
    const tokens = parsePattern(parsed.source, parsed.flavour)
    this.analysis = {
      key,
      parsed,
      tokens,
      redos: tokens.error
        ? { risky: false, reason: null, fix: null, advice: null }
        : checkRedos(tokens.root, parsed.source, parsed.flavour),
      notes: flavourNotes(tokens.root),
    }
    return this.analysis
  }

  get parsed(): ParsedQuery {
    return this.analyse().parsed
  }

  get queryError(): string | null {
    const e = this.parsed.error
    return e ? this.t.t(`error.${e.key}`, e.vars) : null
  }

  get redos(): RedosResult | null {
    const r = this.analyse().redos
    return this.parsed.source ? r : null
  }

  get notes(): FlavourNote[] {
    return this.analyse().notes
  }

  get explainLines(): ExplainLine[] {
    const { parsed, tokens } = this.analyse()
    return explain(tokens.root, { t: this.t.t, flags: parsed.flags })
  }

  get parseError(): string | null {
    const e = this.analyse().tokens.error
    return e ? this.t.t(`parse.${e.key}`, { offset: e.offset }) : null
  }

  get outcome(): RunOutcome | null {
    return this.state.outcome
  }

  private get okResult() {
    const o = this.state.outcome
    return o?.status === 'ok' ? o.result : null
  }

  get replaced(): ReplaceResult | null {
    return this.okResult?.replaced ?? null
  }

  get code(): string {
    const p = this.parsed
    return toCode(this.state.codeLanguage, {
      source: p.source,
      flags: p.flags,
      replacement: p.replacement,
    })
  }

  /** One-line status: errors, timeouts, missing engines, counts. */
  get status(): string {
    const t = this.t.t
    if (this.queryError) return this.queryError
    const o = this.state.outcome
    if (!o) return this.state.running ? t('status.running') : ''
    switch (o.status) {
      case 'timeout':
        return t('status.timeout')
      case 'unsafe':
        return t('status.unsafe')
      case 'error':
        return t('status.error', { message: o.message })
      case 'missing':
        return t('status.missing', {
          list: o.missing.map((m) => `${m.program} (${m.pkg})`).join(', '),
        })
      case 'cancelled':
        return ''
      case 'ok': {
        const n = o.result.matches.length
        let s = n === 0 ? t('status.none') : t('status.count', { count: n }, n)
        if (o.result.truncated) s = t('status.truncated', { count: n })
        if (o.result.partial) s += ` · ${t('status.partial')}`
        if (o.result.note) s += ` · ${t(`status.${o.result.note}`)}`
        return s
      }
    }
  }

  get matchRows(): MatchRow[] {
    const r = this.okResult
    if (!r) return []
    const text = this.state.text
    const sel = this.state.selected
    const from = Math.max(0, sel - VISIBLE_ROWS / 2)
    return r.matches.slice(from, from + VISIBLE_ROWS).map((m, i) => {
      const { line, col } = lineCol(text, m.start)
      return {
        index: from + i,
        position: `${line}:${col}`,
        text: m.text,
        groups: m.groups.map((g) => ({
          label: g.name ?? String(g.index),
          value: g.value === null ? null : visibleWhitespace(g.value),
        })),
      }
    })
  }

  get matchCount(): number {
    return this.okResult?.matches.length ?? 0
  }

  get highlight(): HighlightLine[] {
    const text = this.state.text
    const matches = this.okResult?.matches ?? []
    const sel = matches[this.state.selected]
    const line = sel ? lineCol(text, sel.start).line - 1 : 0
    const { from, to } = visibleWindow(countLines(text), line, VISIBLE_LINES)
    return highlightLines(text, matches, this.state.selected, from, to)
  }

  get libraryRows(): LibraryRow[] {
    const t = this.t.t
    const q = this.state.query.trim().toLocaleLowerCase()
    const rows: LibraryRow[] = this.state.recents
      .filter((r) => !q || r.toLocaleLowerCase().includes(q))
      .slice(0, 10)
      .map((r, i) => ({
        key: `recent:${i}`,
        label: r,
        meta: '',
        section: t('library.recent'),
        entry: null,
        recent: r,
      }))
    for (const e of filterLibrary(LIBRARY, this.state.query, t)) {
      rows.push({
        key: e.id,
        label: t(`library.${e.id}.name`),
        meta: entryQuery(e),
        section: t(`category.${e.category}`),
        entry: e,
        recent: null,
      })
    }
    // Library entries first when filtering by name, recents first otherwise.
    return q ? [...rows.filter((r) => r.entry), ...rows.filter((r) => !r.entry)] : rows
  }

  get selectedLibraryRow(): LibraryRow | null {
    const rows = this.libraryRows
    if (this.state.librarySelected < 0) return null
    return rows[Math.min(this.state.librarySelected, rows.length - 1)] ?? null
  }

  /** The library row Enter picks: the selected one, or the first result of a typed filter. */
  get libraryTarget(): LibraryRow | null {
    if (this.selectedLibraryRow) return this.selectedLibraryRow
    return this.state.query.trim() ? (this.libraryRows[0] ?? null) : null
  }

  // ── Running ───────────────────────────────────────────────────────────────

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.runNow()
    }, DEBOUNCE_MS)
  }

  private async runNow(): Promise<void> {
    if (!this.connected) return
    const seq = ++this.runSeq
    const p = this.parsed
    if (p.error || !p.source) {
      this.matcher.cancel()
      this.store.setState({ outcome: null, running: false })
      return
    }
    this.store.setState({ running: true })
    let outcome: RunOutcome
    if (p.flavour === 'js') {
      outcome = await this.matcher.run(
        {
          source: p.source,
          flags: p.flags,
          text: this.state.text,
          replacement: p.replacement,
          limit: MATCH_LIMIT,
        },
        this.state.settings.timeoutMs
      )
    } else {
      this.matcher.cancel()
      try {
        outcome = await invoke<RunOutcome>('runFlavour', {
          flavour: p.flavour,
          source: p.source,
          flags: p.flags,
          text: this.state.text,
          replacement: p.replacement,
        })
      } catch (err) {
        outcome = { status: 'error', message: err instanceof Error ? err.message : String(err) }
      }
    }
    if (seq !== this.runSeq || !this.connected || outcome.status === 'cancelled') return
    const count = outcome.status === 'ok' ? outcome.result.matches.length : 0
    this.store.setState({
      outcome,
      running: false,
      selected: this.state.selected < 0 ? OMNIBAR_INDEX : Math.min(this.state.selected, count - 1),
    })
  }

  // ── Actions ───────────────────────────────────────────────────────────────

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

  move(delta: number): void {
    // ↓ from the omnibar selects the first row, ↑ on it gives focus back (bindListFocus).
    if (this.state.library) {
      const next = nextListIndex(this.state.librarySelected, delta, this.libraryRows.length)
      this.store.setState({ librarySelected: next })
      return
    }
    const next = nextListIndex(this.state.selected, delta, this.matchCount)
    if (next !== this.state.selected) this.store.setState({ selected: next })
  }

  cyclePanel(): void {
    const i = PANELS.indexOf(this.state.panel)
    this.store.setState({ panel: PANELS[(i + 1) % PANELS.length] })
  }

  cycleLanguage(delta: number): void {
    const i = CODE_LANGUAGES.indexOf(this.state.codeLanguage)
    const n = CODE_LANGUAGES.length
    this.store.setState({ codeLanguage: CODE_LANGUAGES[(i + delta + n) % n] })
  }

  /** Enter: copy what the panel shows (or pick a library entry). */
  async primary(): Promise<void> {
    if (this.state.library) {
      this.pickLibrary()
      return
    }
    const panel = this.state.panel
    if (panel === 'code') return this.copy(this.code)
    if (panel === 'replace') {
      const r = this.replaced
      if (r) return this.copy(r.text)
      return
    }
    // From the omnibar (no match selected): the first match.
    const m = this.okResult?.matches[Math.max(this.state.selected, 0)]
    if (m) await this.copy(m.text)
  }

  /** ⇧Enter: the pattern as a literal for its flavour; kept as a recent. */
  async copyPattern(): Promise<void> {
    const p = this.parsed
    if (!p.source) return
    const lang =
      p.flavour === 'js' ? 'js' : p.flavour === 'py' ? 'py' : p.flavour === 'go' ? 'go' : 'php'
    await this.copy(patternLiteral(lang, p.source, p.flags))
    const query = this.patternQuery
    try {
      const recents = await invoke<string[]>('addRecent', { query })
      if (Array.isArray(recents)) this.store.setState({ recents })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'addRecent')
    }
  }

  /** Ctrl+V: the clipboard becomes the test text. */
  async pasteText(): Promise<void> {
    try {
      const text = await invoke<string>('clipboardText')
      this.store.setState({
        text: typeof text === 'string' ? text : '',
        selected: OMNIBAR_INDEX,
      })
      this.schedule()
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard')
    }
  }

  /** Ctrl+E: swap the omnibar between the pattern and the test text. */
  toggleEdit(): void {
    if (this.state.library) return
    if (this.state.editing) {
      const pattern = this.state.savedQuery
      this.store.setState({ editing: false, query: pattern })
      this.syncSearchPlaceholder()
      this.setOmnibar(pattern)
    } else {
      const shown = toOmnibar(this.state.text)
      this.store.setState({ editing: true, savedQuery: this.state.query, query: shown })
      this.syncSearchPlaceholder()
      this.setOmnibar(shown)
    }
  }

  /** Ctrl+L: the omnibar searches the library; again restores the pattern. */
  toggleLibrary(): void {
    if (this.state.editing) return
    if (this.state.library) {
      const pattern = this.state.savedQuery
      this.store.setState({ library: false, query: pattern })
      this.syncSearchPlaceholder()
      this.setOmnibar(pattern)
      return
    }
    void invoke<string[]>('recents')
      .then((recents) => Array.isArray(recents) && this.store.setState({ recents }))
      .catch(() => undefined)
    this.store.setState({
      library: true,
      savedQuery: this.state.query,
      query: '',
      librarySelected: OMNIBAR_INDEX,
    })
    this.syncSearchPlaceholder()
    this.setOmnibar('')
  }

  private pickLibrary(): void {
    const row = this.libraryTarget
    if (!row) return
    const query = row.entry ? entryQuery(row.entry) : row.recent!
    const patch: Partial<RegexState> = {
      library: false,
      query,
      selected: OMNIBAR_INDEX,
      panel: 'matches',
    }
    if (row.entry) patch.text = entryText(row.entry)
    this.store.setState(patch)
    this.syncSearchPlaceholder()
    this.setOmnibar(query)
    this.schedule()
  }

  /** Ctrl+F: JS → PCRE → Python → Go, as the omnibar prefix. */
  cycleFlavour(): void {
    const p = this.parsed
    const next = FLAVOURS[(FLAVOURS.indexOf(p.flavour) + 1) % FLAVOURS.length]
    this.setOmnibar(withFlavour(this.state.query, next, this.state.settings.defaultFlavour))
  }

  /** The current pattern as a `/…/flags` query (used for the fix suggestion). */
  formatted(source: string): string {
    return formatQuery({ ...this.parsed, source })
  }

  /** Puts the suggested ReDoS fix in the omnibar. */
  applyFix(): void {
    const fix = this.redos?.fix
    if (fix) this.setOmnibar(this.formatted(fix))
  }

  // ── Shell actions ─────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const s = this.state
    const inPattern = () => !this.state.editing && !this.state.library
    const panel = s.panel
    const primaryLabel = s.library
      ? t('actions.use')
      : panel === 'code'
        ? t('actions.copySnippet')
        : panel === 'replace'
          ? t('actions.copyResult')
          : t('actions.copyMatch')
    const canPrimary = () => {
      const st = this.state
      if (st.library) return this.libraryTarget !== null
      if (st.editing) return false
      if (st.panel === 'code') return !!this.parsed.source
      if (st.panel === 'replace') return this.replaced !== null
      return this.matchCount > 0
    }
    return [
      {
        id: 'regex-primary',
        key: 'Enter',
        label: primaryLabel,
        hint: '↵',
        activeOn: canPrimary,
        handler: () => void this.primary(),
      },
      {
        id: 'regex-copy-pattern',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.copyPattern'),
        hint: ['⇧', '↵'],
        activeOn: () => inPattern() && !!this.parsed.source,
        handler: () => void this.copyPattern(),
      },
      pairedKeyAction({
        id: 'regex-navigate',
        label: t('actions.navigate'),
        activeOn: () => (this.state.library ? this.libraryRows.length > 0 : this.matchCount > 0),
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      pairedKeyAction({
        id: 'regex-language',
        axis: 'horizontal',
        label: t('actions.language'),
        activeOn: () => inPattern() && this.state.panel === 'code',
        negative: () => this.cycleLanguage(-1),
        positive: () => this.cycleLanguage(1),
      }),
      {
        id: 'regex-panel',
        key: 'Tab',
        label: t(`panel.${PANELS[(PANELS.indexOf(panel) + 1) % PANELS.length]}`),
        hint: '⇥',
        activeOn: () => !this.state.library,
        handler: () => this.cyclePanel(),
      },
      {
        id: 'regex-paste-text',
        key: 'v',
        modifiers: ['ctrl'],
        label: t('actions.pasteText'),
        hint: ['⌃', 'V'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => inPattern() && this.state.query !== '',
        menuActiveOn: () => inPattern(),
        handler: () => void this.pasteText(),
      },
      {
        id: 'regex-edit-text',
        key: 'e',
        modifiers: ['ctrl'],
        label: s.editing ? t('actions.editPattern') : t('actions.editText'),
        hint: ['⌃', 'E'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => !this.state.library,
        handler: () => this.toggleEdit(),
      },
      {
        id: 'regex-library',
        key: 'l',
        modifiers: ['ctrl'],
        label: s.library ? t('actions.closeLibrary') : t('actions.library'),
        hint: ['⌃', 'L'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => !this.state.editing,
        handler: () => this.toggleLibrary(),
      },
      {
        id: 'regex-flavour',
        key: 'f',
        modifiers: ['ctrl'],
        label: t('actions.flavour', {
          flavour: t(
            `flavour.${FLAVOURS[(FLAVOURS.indexOf(this.parsed.flavour) + 1) % FLAVOURS.length]}`
          ),
        }),
        hint: ['⌃', 'F'],
        section: 'actions',
        showInMenu: true,
        activeOn: inPattern,
        handler: () => this.cycleFlavour(),
      },
      {
        id: 'regex-apply-fix',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.applyFix'),
        hint: ['⌃', 'R'],
        section: 'actions',
        showInMenu: !!this.redos?.fix,
        activeOn: () => inPattern() && !!this.redos?.fix,
        handler: () => this.applyFix(),
      },
    ]
  }
}
