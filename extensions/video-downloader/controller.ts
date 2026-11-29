import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { setToolSearchPlaceholder, BaseExtensionController } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { invoke } from './utils/ipc.ts'
import { mapVideoDownloaderError } from './utils/map-error.ts'
import { filterFormats } from './utils/format.ts'
import { isHttpUrl } from './utils/video-url.ts'
import type { TabId, VideoFormat, VideoMetadata } from './types.ts'
import { bindListFocus } from '../ui-default/src/hooks/list-focus.ts'

const EXT_ID = 'com.nuxy.video-downloader'
const DOWNLOAD_MANAGER_DEEPLINK = 'nuxy://download-manager'
const TABS: { id: TabId; label: string }[] = [
  { id: 'recommended', label: 'Recommended' },
  { id: 'video_audio', label: 'Video & Audio' },
  { id: 'audio_only', label: 'Audio Only' },
  { id: 'video_only', label: 'Video Only' },
  { id: 'all', label: 'All Streams' },
]

export interface VideoDownloaderState {
  url: string
  metadata: VideoMetadata | null
  loading: boolean
  error: string | null
  /** Raw yt-dlp message shown under `error`, so the cause is distinguishable. */
  errorDetail: string | null
  activeTab: TabId
  selectedIndex: number
  focusedPanel: 'left' | 'right'
  ytdlpInstalled: boolean | null
}

export class VideoDownloaderController extends BaseExtensionController<VideoDownloaderState> {
  static readonly tabs = TABS

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        url: '',
        metadata: null,
        loading: false,
        error: null,
        errorDetail: null,
        activeTab: 'recommended',
        selectedIndex: -1,
        focusedPanel: 'right',
        ytdlpInstalled: null,
      },
      onUpdate
    )
  }

  get filteredFormats(): VideoFormat[] {
    if (!this.state.metadata) return []
    return filterFormats(this.state.metadata.formats, this.state.activeTab)
  }

  connect(): void {
    // List focus rule: a selected row (index >= 0) disables the omnibar, -1 gives it back.
    this.cleanups.push(bindListFocus(this.store, (s) => s.selectedIndex))
    this.syncSearchPlaceholder()
    invoke<{ installed: boolean }>('status')
      .then(({ installed }) => this.store.setState({ ytdlpInstalled: installed }))
      .catch((err) => {
        logCaughtError(EXT_ID, err, 'status')
        this.store.setState({ ytdlpInstalled: false })
      })
    this.bindActions()
  }

  disconnect(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    window.core?.shell?.registerShellActions(null)
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setQuery(url: string): void {
    if (this.state.url === url) return
    this.store.setState({
      url,
      metadata: null,
      error: null,
      selectedIndex: -1,
      focusedPanel: 'right',
    })
    window.core?.shell?.refreshShellActions()
    if (isHttpUrl(url)) void this.getFormats()
  }

  /** Mouse click on a tab — switches category and focuses the format list. */
  setActiveTab(activeTab: TabId): void {
    if (this.state.activeTab === activeTab && this.state.focusedPanel === 'right') return
    this.store.setState({ activeTab, selectedIndex: -1, focusedPanel: 'right' })
    window.core?.shell?.refreshShellActions()
  }

  /** Keyboard navigation on the left tab list — stays on the left panel. */
  navigateTab(activeTab: TabId): void {
    if (this.state.activeTab === activeTab) return
    this.store.setState({ activeTab, selectedIndex: -1 })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  /** Mouse affordance for clicking a format row directly — selects it and focuses the right panel. */
  selectFormat(index: number): void {
    this.store.setState({ selectedIndex: index, focusedPanel: 'right' })
    window.core?.shell?.refreshShellActions()
  }

  /** Moves focus to the left (tab) panel — selection in the right panel is cleared, mirroring Settings. */
  focusLeftPanel(): void {
    this.store.setState({ focusedPanel: 'left', selectedIndex: -1 })
    window.core?.shell?.refreshShellActions()
  }

  /** Moves focus to the right (format list) panel and selects its first row. */
  focusRightPanel(): void {
    const formats = this.filteredFormats
    this.store.setState({
      focusedPanel: 'right',
      selectedIndex: formats.length > 0 ? 0 : -1,
    })
    window.core?.shell?.refreshShellActions()
  }

  async getFormats(): Promise<void> {
    const { url } = this.state
    if (!url.trim()) return
    this.store.setState({ error: null, errorDetail: null, metadata: null, loading: true })
    try {
      const metadata = await invoke<VideoMetadata>('getFormats', { url: url.trim() })
      const formats = filterFormats(metadata.formats, 'recommended')
      this.store.setState({
        metadata,
        loading: false,
        activeTab: 'recommended',
        selectedIndex: formats.length > 0 ? 0 : -1,
        focusedPanel: 'right',
      })
    } catch (e) {
      const [message, ...rest] = mapVideoDownloaderError(e, this.t.t).split('\n')
      this.store.setState({
        error: message,
        errorDetail: rest.join('\n').trim() || null,
        loading: false,
      })
    }
    window.core?.shell?.refreshShellActions()
  }

  async startDownload(formatId: string): Promise<void> {
    const { metadata } = this.state
    if (!metadata) return
    const format = this.filteredFormats.find((f) => f.formatId === formatId)
    const resolution = format ? format.resolution : formatId
    try {
      await invoke('download', {
        url: this.state.url.trim(),
        formatId,
        resolution,
        metadata: {
          title: metadata.title,
          thumbnail: metadata.thumbnail,
          duration: metadata.duration,
          uploader: metadata.uploader,
        },
      })
      this.store.setState({ url: '', metadata: null, selectedIndex: -1, focusedPanel: 'right' })
      void window.core?.deeplink?.dispatch?.(DOWNLOAD_MANAGER_DEEPLINK)
    } catch (e) {
      this.store.setState({ error: mapVideoDownloaderError(e, this.t.t) })
    }
  }

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  private bindActions(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }

  private buildActions(): ShellAction[] {
    const t = this.t.t
    const { metadata, url, loading } = this.state

    if (!metadata) {
      return [
        {
          id: 'video-downloader-fetch',
          key: 'Enter',
          label: t('actions.fetchFormats'),
          hint: '↵',
          activeOn: () => !!url.trim() && !loading,
          handler: () => void this.getFormats(),
        },
      ]
    }

    return this.state.focusedPanel === 'left'
      ? this.buildLeftPanelActions(t)
      : this.buildRightPanelActions(t)
  }

  private buildLeftPanelActions(t: (key: string) => string): ShellAction[] {
    const currentIdx = TABS.findIndex((tab) => tab.id === this.state.activeTab)

    return [
      pairedKeyAction({
        id: 'video-downloader-tab-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        negative: () => {
          if (currentIdx > 0) this.navigateTab(TABS[currentIdx - 1].id)
        },
        positive: () => {
          if (currentIdx < TABS.length - 1) this.navigateTab(TABS[currentIdx + 1].id)
        },
      }),
      {
        id: 'video-downloader-focus-right',
        key: 'ArrowRight',
        label: '',
        handler: () => this.focusRightPanel(),
      },
      {
        id: 'video-downloader-open-tab',
        key: 'Enter',
        label: t('actions.openTab'),
        hint: '↵',
        handler: () => this.focusRightPanel(),
      },
    ]
  }

  private buildRightPanelActions(t: (key: string) => string): ShellAction[] {
    const { selectedIndex } = this.state
    const formats = this.filteredFormats

    return [
      {
        id: 'video-downloader-focus-left',
        key: 'ArrowLeft',
        label: '',
        handler: () => this.focusLeftPanel(),
      },
      pairedKeyAction({
        id: 'video-downloader-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => formats.length > 0,
        // ↑ on the first format hands focus back to the omnibar (list focus rule); ← goes left.
        negative: () => this.setSelectedIndex((i) => (i <= 0 ? -1 : i - 1)),
        positive: () =>
          this.setSelectedIndex((i) => (i >= formats.length - 1 ? formats.length - 1 : i + 1)),
      }),
      {
        id: 'video-downloader-download',
        key: 'Enter',
        label: t('actions.download'),
        hint: '↵',
        activeOn: () => selectedIndex >= 0 && selectedIndex < formats.length,
        handler: () => {
          if (selectedIndex >= 0 && selectedIndex < formats.length) {
            void this.startDownload(formats[selectedIndex].formatId)
          }
        },
      },
    ]
  }
}
