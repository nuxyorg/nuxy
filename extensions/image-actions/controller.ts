/* cspell:ignore ollama */
import type { QueryAttachment, ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  listHasFocus,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import { joinParagraphs } from './utils/ocr.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import type { HideResult, OcrResult } from './types.ts'

/** Longest text handed to Ollama through the deeplink. */
const ASK_MAX_CHARS = 8000

export type OcrStatus = 'idle' | 'loading' | 'ok' | 'missing' | 'error'

export interface ImageActionsState {
  attachment: QueryAttachment | null
  status: OcrStatus
  paragraphs: string[]
  langs: string[]
  /** Packages to install when status is `missing`. */
  packages: string[]
  error: string | null
  query: string
  /** Index into `visible`. */
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /** Checked paragraph indices (into `paragraphs`), in the order they were checked. */
  checked: number[]
}

export interface VisibleParagraph {
  index: number
  text: string
}

export class ImageActionsController extends BaseExtensionController<ImageActionsState> {
  private generation = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        attachment: null,
        status: 'idle',
        paragraphs: [],
        langs: [],
        packages: [],
        error: null,
        query: '',
        selectedIndex: OMNIBAR_INDEX,
        checked: [],
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
  }

  disconnect(): void {
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  // ── Derived ────────────────────────────────────────────────────────────────

  get visible(): VisibleParagraph[] {
    const q = this.state.query.trim().toLocaleLowerCase()
    const all = this.state.paragraphs.map((text, index) => ({ index, text }))
    if (!q) return all
    return all.filter((p) => p.text.toLocaleLowerCase().includes(q))
  }

  get selected(): VisibleParagraph | null {
    return this.visible[this.state.selectedIndex] ?? null
  }

  /** "12 paragraphs · 2 selected" */
  get summary(): string {
    const t = this.t.t
    const count = this.visible.length
    const parts = [t('summary.paragraphs', { count }, count)]
    if (this.state.checked.length) {
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    }
    return parts.join(' · ')
  }

  isChecked(index: number): boolean {
    return this.state.checked.includes(index)
  }

  /** Checked paragraphs in document order, else every visible paragraph. */
  get copyText(): string {
    const { checked, paragraphs } = this.state
    if (checked.length) {
      return joinParagraphs([...checked].sort((a, b) => a - b).map((i) => paragraphs[i] ?? ''))
    }
    return joinParagraphs(this.visible.map((p) => p.text))
  }

  // ── Inputs ─────────────────────────────────────────────────────────────────

  setAttachments(list: QueryAttachment[] | null | undefined): void {
    const image = (list ?? []).find((a) => a?.kind === 'image') ?? null
    if (image?.path === this.state.attachment?.path) return
    this.generation++
    this.store.setState({
      attachment: image,
      status: 'idle',
      paragraphs: [],
      langs: [],
      packages: [],
      error: null,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      checked: [],
    })
    if (image) void this.runOcr()
    window.core?.shell?.refreshShellActions()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.visible.length - 1)
    syncOmniBarFocus(prev, next)
    this.focusRow(next)
  }

  private focusRow(index: number): void {
    this.store.setState({ selectedIndex: index })
    window.core?.shell?.refreshShellActions()
  }

  // ── OCR ────────────────────────────────────────────────────────────────────

  /** Runs OCR on the attachment; the previous text stays visible until the answer arrives. */
  async runOcr(): Promise<void> {
    const image = this.state.attachment
    if (!image) return
    const generation = ++this.generation
    this.store.setState({ status: 'loading', error: null })
    try {
      const res = await invoke<OcrResult>('ocr', { path: image.path })
      if (generation !== this.generation) return
      if (res.status === 'ok') {
        this.store.setState({
          status: 'ok',
          paragraphs: res.paragraphs,
          langs: res.langs,
          checked: [],
          selectedIndex: releaseListFocus(this.state.selectedIndex),
        })
      } else if (res.status === 'missing') {
        this.store.setState({ status: 'missing', packages: res.packages, paragraphs: [] })
      } else {
        this.store.setState({ status: 'error', error: res.message })
      }
    } catch (err) {
      if (generation !== this.generation) return
      logCaughtError(EXT_ID, err, 'ocr')
      this.store.setState({ status: 'error', error: (err as Error)?.message ?? String(err) })
    }
    window.core?.shell?.refreshShellActions()
  }

  // ── Selection ──────────────────────────────────────────────────────────────

  toggleCurrent(): void {
    const row = this.selected
    if (!row) return
    const { checked } = this.state
    this.store.setState({
      checked: checked.includes(row.index)
        ? checked.filter((i) => i !== row.index)
        : [...checked, row.index],
    })
    window.core?.shell?.refreshShellActions()
  }

  toggleAll(): void {
    const visible = this.visible.map((p) => p.index)
    const allChecked = visible.length > 0 && visible.every((i) => this.isChecked(i))
    this.store.setState({ checked: allChecked ? [] : visible })
    window.core?.shell?.refreshShellActions()
  }

  clearChecked(): void {
    this.store.setState({ checked: [] })
    window.core?.shell?.refreshShellActions()
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  async copy(): Promise<void> {
    const text = this.copyText
    if (!text) return
    try {
      await invoke('copyText', { text })
      window.UI?.toast?.(this.t.t('toast.copied'), { type: 'success' })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'copyText')
      window.UI?.toast?.(this.t.t('error.actionFailed'), { type: 'error' })
    }
  }

  /** Opens Ollama with the text as its query (`nuxy://com.nuxy.ollama/ask?q=…`). */
  async askAi(): Promise<void> {
    const text = this.copyText.slice(0, ASK_MAX_CHARS)
    if (!text) return
    const url = `nuxy://com.nuxy.ollama/ask?q=${encodeURIComponent(text)}`
    try {
      await window.core?.deeplink?.dispatch?.(url)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'askAi')
    }
  }

  async imageAction(channel: 'lens' | 'copy' | 'save'): Promise<void> {
    const image = this.state.attachment
    if (!image) return
    const payload =
      channel === 'save' ? { path: image.path } : { path: image.path, mime: image.mime }
    try {
      const res = await invoke<Partial<HideResult>>(channel, payload)
      if (res?.hide) window.core?.window?.hide?.()
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(this.t.t('error.actionFailed'), { type: 'error' })
    }
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const count = this.visible.length
    const { checked, status } = this.state
    const listFocused = listHasFocus(this.state.selectedIndex)
    const hasText = status === 'ok' && count > 0
    const hasImage = this.state.attachment !== null
    const selectedCount = checked.length

    return [
      listNavKeyAction({
        id: 'image-actions-navigate',
        label: t('actions.navigate'),
        activeOn: () => hasText,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.visible.length,
      }),
      {
        id: 'image-actions-copy',
        key: 'Enter',
        label: selectedCount
          ? t('actions.copySelected', { count: selectedCount }, selectedCount)
          : t('actions.copyAll'),
        hint: '↵',
        activeOn: () => hasText,
        handler: () => void this.copy(),
      },
      {
        // Same copy as Enter, for muscle memory. Selected omnibar text still copies
        // natively (the shell lets Ctrl+C through while a text field has a selection).
        id: 'image-actions-copy-ctrl-c',
        key: 'c',
        modifiers: ['ctrl'],
        label: selectedCount
          ? t('actions.copySelected', { count: selectedCount }, selectedCount)
          : t('actions.copyAll'),
        activeOn: () => hasText,
        handler: () => void this.copy(),
      },
      {
        id: 'image-actions-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => listFocused && hasText && this.selected !== null,
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'image-actions-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: hasText,
        // In the omnibar Ctrl+A selects its text; the palette works from anywhere.
        activeOn: () => listFocused && hasText,
        menuActiveOn: () => hasText,
        handler: () => this.toggleAll(),
      },
      {
        id: 'image-actions-escape',
        key: 'Escape',
        label: t('actions.clearSelection'),
        breadcrumb: [t('summary.selected', { count: this.state.checked.length })],
        hint: 'Esc',
        activeOn: () => this.state.checked.length > 0,
        handler: () => this.clearChecked(),
      },
      {
        id: 'image-actions-ask-text',
        label: t('actions.askText'),
        section: 'actions',
        showInMenu: hasText,
        activeOn: () => hasText,
        handler: () => void this.askAi(),
      },
      {
        id: 'image-actions-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: hasImage,
        activeOn: () => hasImage,
        handler: () => void this.runOcr(),
      },
      {
        id: 'image-actions-lens',
        label: t('actions.lens'),
        section: 'image',
        showInMenu: hasImage,
        activeOn: () => hasImage,
        handler: () => void this.imageAction('lens'),
      },
      {
        id: 'image-actions-copy-image',
        label: t('actions.copy'),
        section: 'image',
        showInMenu: hasImage,
        activeOn: () => hasImage,
        handler: () => void this.imageAction('copy'),
      },
      {
        id: 'image-actions-save',
        label: t('actions.save'),
        section: 'image',
        showInMenu: hasImage,
        activeOn: () => hasImage,
        handler: () => void this.imageAction('save'),
      },
    ]
  }
}
