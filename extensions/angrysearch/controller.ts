import type { ShellAction } from '@nuxyorg/core'
import { html, logCaughtError, render } from '@nuxyorg/core'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { setToolSearchPlaceholder, BaseExtensionController } from '@nuxyorg/extension-sdk'
import type { TypedInvoker } from '@nuxyorg/extension-sdk'
import type { AngrysearchItem, DbStatus, FilePreview, IpcChannels } from './types.ts'
import { bindListFocus } from '../ui-default/src/hooks/list-focus.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

const EXT_ID = 'com.nuxy.angrysearch'
const MIN_QUERY_LENGTH = 3
const SEARCH_DEBOUNCE_MS = 150
const STATUS_POLL_MS = 2000
/** Wait for arrow-key navigation to settle before reading a file. */
const PREVIEW_DEBOUNCE_MS = 120
const PREVIEW_CACHE_SIZE = 30

export interface AngrysearchState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  query: string
  items: AngrysearchItem[]
  status: DbStatus | null
  regexMode: boolean
  selectedIndex: number
  /** Preview of the selected result; null while loading, on failure, or with no selection. */
  preview: FilePreview | null
}

export class AngrysearchController extends BaseExtensionController<AngrysearchState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private statusPollTimer: ReturnType<typeof setInterval> | null = null
  private searchGen = 0
  private previewTimer: ReturnType<typeof setTimeout> | null = null
  private previewGen = 0
  private previewCache = new Map<string, FilePreview>()
  private omniPortalHost: HTMLSpanElement | null = null

  private invoke: TypedInvoker<IpcChannels> = async (channel, ...args) => {
    const res = (await window.core.ipc.invoke(EXT_ID, channel, args[0], {
      callerExtId: EXT_ID,
    })) as {
      success: boolean
      data?: unknown
      error?: string
    } | null
    if (!res?.success) throw new Error(res?.error ?? 'IPC failed')
    return res.data as never
  }

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        items: [],
        status: null,
        regexMode: false,
        selectedIndex: -1,
        preview: null,
        detailFocused: false,
      },
      onUpdate
    )
  }

  connect(): void {
    // List focus rule: a selected row (index >= 0) disables the omnibar, -1 gives it back.
    this.cleanups.push(bindListFocus(this.store, (s) => s.selectedIndex))
    if (!window.core?.ipc) return
    this.syncSearchPlaceholder()

    this.invoke('getStatus')
      .then((status) => {
        this.store.setState({ status })
        if (status.isUpdating) this.startStatusPoll()
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'getStatus'))

    this.bindKeyboard()
  }

  disconnect(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    if (this.previewTimer) clearTimeout(this.previewTimer)
    this.previewGen++
    this.previewCache.clear()
    this.stopStatusPoll()
    this.clearOmniBarPortal()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
    window.core?.shell?.registerShellActions(null)
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setQuery(query: string): void {
    if (this.state.query === query) return
    this.detailPanel.reset()
    this.store.setState({ query, selectedIndex: -1 })
    this.syncSearch()
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    if (next !== prev) this.detailPanel.reset()
    this.store.setState({ selectedIndex: next, detailFocused: false })
    this.syncPreview()
    window.core?.shell?.refreshShellActions()
  }

  get selectedItem(): AngrysearchItem | null {
    return this.state.items[this.state.selectedIndex] ?? null
  }

  setRegexMode(value: boolean | ((prev: boolean) => boolean)): void {
    const prev = this.state.regexMode
    const next = typeof value === 'function' ? value(prev) : value
    this.store.setState({ regexMode: next, selectedIndex: -1 })
    this.syncOmniBarPortal()
    this.syncSearch()
    window.core?.shell?.refreshShellActions()
  }

  /** Shows a `.*` badge at the omnibar's right edge while regex mode is on. */
  private syncOmniBarPortal(): void {
    const shell = window.core?.shell
    if (!shell) return
    if (!this.state.regexMode) {
      this.clearOmniBarPortal()
      return
    }
    // The host is handed to the shell's omnibar, outside this tool's render tree,
    // and must survive the tool's empty-state branch, so it can't come from a template.
    // eslint-disable-next-line no-restricted-syntax
    this.omniPortalHost ??= document.createElement('span')
    render(
      html`<nuxy-tag variant="blue" title=${this.t.t('mode.regex')}>.*</nuxy-tag>`,
      this.omniPortalHost
    )
    shell.setOmniBarPortal(this.omniPortalHost)
  }

  private clearOmniBarPortal(): void {
    if (!this.omniPortalHost) return
    render(html``, this.omniPortalHost)
    this.omniPortalHost = null
    window.core?.shell?.setOmniBarPortal(null)
  }

  handleOpen(item: AngrysearchItem): void {
    this.invoke('openFile', item.value).catch((err) => logCaughtError(EXT_ID, err, 'openFile'))
    window.core?.window?.hide?.()
  }

  handleOpenLocation(item: AngrysearchItem): void {
    this.invoke('openLocation', item.value).catch((err) =>
      logCaughtError(EXT_ID, err, 'openLocation')
    )
    window.core?.window?.hide?.()
  }

  triggerUpdate(): void {
    this.invoke('updateDatabase')
      .then(() => {
        const status = this.state.status
        this.store.setState({ status: status ? { ...status, isUpdating: true } : status })
        this.startStatusPoll()
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'updateDatabase'))
  }

  private startStatusPoll(): void {
    if (this.statusPollTimer) return
    this.statusPollTimer = setInterval(() => {
      this.invoke('getStatus')
        .then((status) => {
          this.store.setState({ status })
          if (!status.isUpdating) this.stopStatusPoll()
        })
        .catch((err) => logCaughtError(EXT_ID, err, 'getStatus'))
    }, STATUS_POLL_MS)
  }

  private stopStatusPoll(): void {
    if (this.statusPollTimer) {
      clearInterval(this.statusPollTimer)
      this.statusPollTimer = null
    }
  }

  private syncSearch(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    // Selection was reset by the caller: drop the old preview until results arrive.
    this.syncPreview()
    const { query, regexMode } = this.state

    if (query.trim().length < MIN_QUERY_LENGTH) {
      this.store.setState({ items: [] })
      return
    }

    const generation = ++this.searchGen
    this.searchTimer = setTimeout(() => {
      if (generation !== this.searchGen) return
      this.invoke('search', { query, regex: regexMode })
        .then((result) => {
          if (generation !== this.searchGen) return
          // Fresh results: re-read files so the preview is not stale.
          this.previewCache.clear()
          this.store.setState({
            items: result.items,
            selectedIndex: result.items.length > 0 ? 0 : -1,
          })
          this.syncPreview()
        })
        .catch((err) => {
          if (generation !== this.searchGen) return
          logCaughtError(EXT_ID, err, 'search')
          this.store.setState({ items: [] })
          this.syncPreview()
        })
    }, SEARCH_DEBOUNCE_MS)
  }

  /**
   * Loads the preview for the selected result: cached paths show at once,
   * others after a short debounce so fast navigation does not read every file.
   */
  private syncPreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer)
    this.previewTimer = null
    const path = this.selectedItem?.value
    if (path && this.state.preview?.path === path) return
    const generation = ++this.previewGen

    const cached = path ? this.previewCache.get(path) : undefined
    if (!path || cached) {
      if (path && cached) {
        // Refresh LRU position.
        this.previewCache.delete(path)
        this.previewCache.set(path, cached)
      }
      this.store.setState({ preview: cached ?? null })
      return
    }

    if (this.state.preview) this.store.setState({ preview: null })
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null
      this.invoke('preview', { path })
        .then((preview) => {
          this.cachePreview(path, preview)
          if (generation !== this.previewGen) return
          this.store.setState({ preview })
          // "Preview anyway" in Ctrl+K depends on the loaded preview.
          window.core?.shell?.refreshShellActions()
        })
        .catch((err) => logCaughtError(EXT_ID, err, 'preview'))
    }, PREVIEW_DEBOUNCE_MS)
  }

  /** The selected result's preview was skipped for size but can be loaded on request. */
  get canPreviewAnyway(): boolean {
    const { preview } = this.state
    return (
      preview?.kind === 'none' && preview.forceable && preview.path === this.selectedItem?.value
    )
  }

  /** Loads a preview that was skipped for size ("preview anyway"). */
  previewAnyway(): void {
    if (!this.canPreviewAnyway) return
    const path = this.selectedItem!.value
    const generation = ++this.previewGen
    this.invoke('preview', { path, force: true })
      .then((preview) => {
        this.cachePreview(path, preview)
        if (generation !== this.previewGen) return
        this.store.setState({ preview })
        window.core?.shell?.refreshShellActions()
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'preview'))
  }

  private cachePreview(path: string, preview: FilePreview): void {
    this.previewCache.delete(path)
    this.previewCache.set(path, preview)
    if (this.previewCache.size > PREVIEW_CACHE_SIZE) {
      const oldest = this.previewCache.keys().next().value
      if (oldest !== undefined) this.previewCache.delete(oldest)
    }
  }

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  /**
   * Single source of truth for both the footer (actions with a `hint`) and
   * the Ctrl+K palette (actions with `showInMenu: true`).
   */
  private buildActions(): ShellAction[] {
    const { items } = this.state
    const t = this.t.t

    return [
      pairedKeyAction({
        id: 'angrysearch-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => !this.state.detailFocused,
        negative: () => {
          if (items.length === 0) return
          // ↑ on the first row hands focus back to the omnibar (list focus rule).
          this.setSelectedIndex((prev) => (prev <= 0 ? -1 : prev - 1))
        },
        positive: () => {
          if (items.length === 0) return
          this.setSelectedIndex((prev) => Math.min(prev + 1, items.length - 1))
        },
      }),
      ...this.detailPanel.actions(
        'angrysearch',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selectedItem?.title ?? ''],
        },
        // Enter already opens the file: only → enters the preview.
        { focusable: true, enabled: () => this.selectedItem !== null, enterFocuses: false }
      ),
      {
        id: 'angrysearch-open',
        key: 'Enter',
        label: t('actions.openFile'),
        hint: '↵',
        activeOn: () => this.state.selectedIndex >= 0,
        handler: () => {
          const item = this.state.items[this.state.selectedIndex]
          if (item) this.handleOpen(item)
        },
      },
      {
        id: 'angrysearch-open-location',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.openFolder'),
        hint: ['⇧', '↵'],
        activeOn: () => this.state.selectedIndex >= 0,
        handler: () => {
          const item = this.state.items[this.state.selectedIndex]
          if (item) this.handleOpenLocation(item)
        },
      },
      {
        id: 'angrysearch-preview-anyway',
        key: 'p',
        modifiers: ['ctrl'],
        label: t('actions.previewAnyway'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.canPreviewAnyway,
        handler: () => this.previewAnyway(),
      },
      {
        id: 'angrysearch-toggle-regex',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.toggleRegex'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.setRegexMode((prev) => !prev),
      },
      {
        id: 'angrysearch-update-database',
        key: 'u',
        modifiers: ['ctrl'],
        label: t('actions.updateDatabase'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.triggerUpdate(),
      },
    ]
  }

  private bindKeyboard(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }
}
