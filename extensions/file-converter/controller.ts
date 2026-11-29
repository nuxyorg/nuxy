import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  listHasFocus,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { isImageBatch, targetsForPaths } from './utils/formats.ts'
import { mergePaths } from './utils/resolve-clipboard.ts'
import type { ConvertResult, FilePreview, InputInfo, ResolveResult } from './types.ts'

export type UiPhase = 'empty' | 'ready' | 'converting' | 'done' | 'error'

export interface FileConverterState {
  phase: UiPhase
  input: InputInfo | null
  /** Right-panel preview of the input, or of the output after a successful convert. */
  preview: FilePreview | null
  /** Which page in a multi-image batch is shown in the stage. */
  previewIndex: number
  /** `-1`: the omnibar has focus and no target format is selected (list focus rule). */
  selectedIndex: number
  error: string | null
  missing: { program: string; packages: string[] } | null
  outputPath: string | null
  query: string
}

function toast(message: string, type: 'success' | 'error' | 'info' = 'info'): void {
  window.UI?.toast?.(message, { type })
}

export class FileConverterController extends BaseExtensionController<FileConverterState> {
  private connected = false
  private convertSeq = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        phase: 'empty',
        input: null,
        preview: null,
        previewIndex: 0,
        selectedIndex: OMNIBAR_INDEX,
        error: null,
        missing: null,
        outputPath: null,
        query: '',
      },
      onUpdate
    )
  }

  connect(): void {
    this.connected = true
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.convertSeq++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  protected onStoreChange(): void {
    window.core?.shell?.refreshShellActions?.()
    this.onUpdate()
  }

  setQuery(query: string): void {
    this.store.setState({ query: query ?? '' })
  }

  get targets() {
    return this.state.input?.targets ?? []
  }

  get selectedTarget() {
    return this.targets[this.state.selectedIndex] ?? null
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.targets.length - 1)
    syncOmniBarFocus(prev, next)
    this.store.setState({ selectedIndex: next })
  }

  async pasteFromClipboard(): Promise<void> {
    try {
      const res = await invoke<ResolveResult>('resolveClipboard')
      if (!this.connected) return
      this.applyResolve(res)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'resolveClipboard')
      this.store.setState({
        phase: 'error',
        error: String(err),
        input: null,
        preview: null,
        previewIndex: 0,
        outputPath: null,
        missing: null,
      })
    }
  }

  clearBatch(): void {
    this.store.setState({
      phase: 'empty',
      input: null,
      preview: null,
      previewIndex: 0,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      error: null,
      missing: null,
      outputPath: null,
    })
  }

  async selectPage(index: number): Promise<void> {
    const input = this.state.input
    if (!input?.paths.length) return
    const i = Math.max(0, Math.min(index, input.paths.length - 1))
    const path = input.paths[i]!
    this.store.setState({
      previewIndex: i,
      input: { ...input, path, name: input.paths.length > 1 ? input.name : input.name },
    })
    const thumb = input.thumbs[i]
    if (thumb) {
      this.store.setState({
        preview: {
          kind: 'image',
          name: path.split('/').pop() ?? path,
          family: 'image',
          ext: path.split('.').pop()?.toLowerCase() ?? 'png',
          size: null,
          url: thumb,
          mime: 'image/png',
          meta: this.state.preview?.meta ?? [],
        },
      })
      return
    }
    try {
      const preview = await invoke<FilePreview | null>('preview', { path })
      if (!this.connected) return
      if (preview) this.store.setState({ preview })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'preview')
    }
  }

  private applyResolve(res: ResolveResult): void {
    if (res.status === 'ok' && res.input) {
      const current = this.state.input
      const incoming = res.input
      const canAppend = current && current.paths.length > 0 && incoming.paths.length > 0

      if (canAppend) {
        const paths = mergePaths(current.paths, incoming.paths)
        const added = paths.length - current.paths.length
        if (added > 0) {
          const thumbs = [
            ...current.thumbs,
            ...incoming.thumbs.slice(0, Math.max(0, paths.length - current.thumbs.length)),
          ]
          while (thumbs.length < paths.length) thumbs.push('')
          const images = isImageBatch(paths)
          const input: InputInfo = {
            ...current,
            path: paths[0]!,
            paths,
            thumbs: thumbs.slice(0, paths.length),
            name: images
              ? this.t.t('batch.images', { count: paths.length }, paths.length)
              : this.t.t('batch.files', { count: paths.length }, paths.length),
            family: images ? 'image' : current.family,
            targets: targetsForPaths(paths),
            fromClipboardImage: current.fromClipboardImage && incoming.fromClipboardImage,
          }
          this.store.setState({
            phase: 'ready',
            input,
            preview: res.preview ?? this.state.preview,
            selectedIndex: releaseListFocus(this.state.selectedIndex),
            error: null,
            missing: null,
            outputPath: null,
          })
          toast(this.t.t('toast.added', { count: added }, added), 'success')
          return
        }
      }

      this.store.setState({
        phase: 'ready',
        input: incoming,
        preview: res.preview ?? null,
        previewIndex: 0,
        selectedIndex: releaseListFocus(this.state.selectedIndex),
        error: null,
        missing: null,
        outputPath: null,
      })
      return
    }
    this.store.setState({
      phase: res.status === 'empty' ? 'empty' : 'error',
      input: null,
      preview: null,
      previewIndex: 0,
      error: res.error ?? this.t.t('error.emptyClipboard'),
      missing: null,
      outputPath: null,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
    })
    if (res.status === 'empty') {
      toast(this.t.t('error.emptyClipboard'), 'info')
    } else if (res.error) {
      toast(res.error, 'error')
    }
  }

  async convertSelected(): Promise<void> {
    const input = this.state.input
    const target = this.selectedTarget
    if (!input || !target || this.state.phase === 'converting') return

    const seq = ++this.convertSeq
    this.store.setState({ phase: 'converting', error: null, missing: null, outputPath: null })

    try {
      const res = await invoke<ConvertResult>('convert', {
        path: input.path,
        paths: input.paths.length > 1 ? input.paths : undefined,
        targetId: target.id,
        fromClipboardImage: input.fromClipboardImage,
      })
      if (!this.connected || seq !== this.convertSeq) return

      if (res.status === 'ok' && res.outputPath) {
        this.store.setState({
          phase: 'done',
          outputPath: res.outputPath,
          preview: res.preview ?? this.state.preview,
          error: null,
          missing: null,
        })
        const n = res.outputPaths?.length ?? 0
        toast(
          n > 1 ? this.t.t('toast.convertedMany', { count: n }, n) : this.t.t('toast.converted'),
          'success'
        )
        return
      }
      if (res.status === 'missing' && res.missing) {
        this.store.setState({
          phase: 'error',
          missing: res.missing,
          error: this.t.t('error.missingBinary', {
            program: res.missing.program,
            packages: res.missing.packages.join(' '),
          }),
          outputPath: null,
        })
        toast(this.t.t('toast.failed'), 'error')
        return
      }
      this.store.setState({
        phase: 'error',
        error: res.error ?? this.t.t('toast.failed'),
        missing: null,
        outputPath: null,
      })
      toast(this.t.t('toast.failed'), 'error')
    } catch (err) {
      logCaughtError(EXT_ID, err, 'convert')
      if (!this.connected || seq !== this.convertSeq) return
      this.store.setState({
        phase: 'error',
        error: String(err),
        missing: null,
        outputPath: null,
      })
      toast(this.t.t('toast.failed'), 'error')
    }
  }

  async revealOutput(): Promise<void> {
    const path = this.state.outputPath
    if (!path) return
    try {
      await invoke('reveal', { path })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'reveal')
    }
  }

  async copyOutput(mode: 'path' | 'files' | 'image'): Promise<void> {
    const path = this.state.outputPath
    if (!path) return
    try {
      const res = await invoke<{ ok: boolean }>('copyResult', { path, mode })
      if (res?.ok) toast(this.t.t('toast.copied'), 'success')
    } catch (err) {
      logCaughtError(EXT_ID, err, 'copyResult')
    }
  }

  async installMissing(): Promise<void> {
    const pkgs = this.state.missing?.packages
    if (!pkgs?.length) return
    const q = pkgs.join(' ')
    try {
      await window.core?.deeplink?.dispatch?.(
        `nuxy://com.nuxy.packages/search?q=${encodeURIComponent(q)}`
      )
    } catch (err) {
      logCaughtError(EXT_ID, err, 'installMissing')
    }
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const hasTargets = this.targets.length > 0
    const converting = this.state.phase === 'converting'
    const hasOutput = !!this.state.outputPath
    const hasMissing = !!this.state.missing
    const pageCount = this.state.input?.paths.length ?? 0
    const hasBatch = pageCount > 0

    return [
      {
        id: 'fc-paste',
        key: 'v',
        modifiers: ['ctrl'],
        label: t('actions.paste'),
        hint: ['⌃', 'V'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => !converting,
        handler: () => void this.pasteFromClipboard(),
      },
      // ↓ from the omnibar selects the first format, ↑ on it gives focus back.
      listNavKeyAction({
        id: 'fc-navigate',
        label: t('actions.convert'),
        activeOn: () => hasTargets && !converting,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.store.setState({ selectedIndex: i }),
        getCount: () => this.targets.length,
      }),
      // ←/→ steps through the thumbnails of a multi-image batch. While the user types
      // in the omnibar the arrows belong to the text cursor.
      pairedKeyAction({
        id: 'fc-page',
        axis: 'horizontal',
        label: t('actions.page'),
        activeOn: () =>
          pageCount > 1 &&
          !converting &&
          (listHasFocus(this.state.selectedIndex) || this.state.query === ''),
        negative: () => void this.selectPage(this.state.previewIndex - 1),
        positive: () => void this.selectPage(this.state.previewIndex + 1),
      }),
      {
        id: 'fc-convert',
        key: 'Enter',
        label: t('actions.convert'),
        hint: '↵',
        section: 'actions',
        showInMenu: hasTargets && this.selectedTarget !== null,
        activeOn: () => this.selectedTarget !== null && !converting,
        handler: () => void this.convertSelected(),
      },
      {
        id: 'fc-clear',
        key: 'Backspace',
        modifiers: ['ctrl'],
        label: t('actions.clear'),
        section: 'actions',
        showInMenu: hasBatch,
        activeOn: () => hasBatch && !converting,
        handler: () => this.clearBatch(),
      },
      {
        id: 'fc-reveal',
        key: 'o',
        modifiers: ['ctrl'],
        label: t('actions.reveal'),
        section: 'actions',
        showInMenu: hasOutput,
        activeOn: () => hasOutput,
        handler: () => void this.revealOutput(),
      },
      {
        id: 'fc-copy-path',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyPath'),
        section: 'actions',
        showInMenu: hasOutput,
        activeOn: () => hasOutput,
        handler: () => void this.copyOutput('path'),
      },
      {
        id: 'fc-copy-file',
        label: t('actions.copyFile'),
        section: 'actions',
        showInMenu: hasOutput,
        activeOn: () => hasOutput,
        handler: () => void this.copyOutput('files'),
      },
      {
        id: 'fc-install',
        label: t('actions.install', { program: this.state.missing?.program ?? '' }),
        section: 'actions',
        showInMenu: hasMissing,
        activeOn: () => hasMissing,
        handler: () => void this.installMissing(),
      },
    ]
  }
}
