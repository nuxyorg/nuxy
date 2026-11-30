/* cspell:ignore prefs unhides */
import type {
  DeeplinkSource,
  ExtensionCategory,
  ShellAction,
  ShellBridgeSnapshot,
  ReactiveControllerHost,
  ToolWindowSize,
} from '@nuxyorg/core'
import { flattenShellActions, logCaughtError } from '@nuxyorg/core'
import { createStore, type Store, createTranslator, type Translator } from '@nuxyorg/extension-sdk'
import { getZoom } from './utils/zoom.ts'
import { resolveLayoutHeight, resolveLayoutWidth } from './utils.ts'
import { measureNaturalSize, resolveToolWindowSize, type NaturalSize } from './utils/auto-size.ts'
import { SHELL_EXT_ID } from './utils.ts'
import { resolveHoldMs } from './hold-ms.ts'
import { CommandPaletteController } from './controllers/command-palette-controller.ts'
import { ToolController } from './controllers/tool-controller.ts'
import { ProviderController } from './controllers/provider-controller.ts'
import { WindowController } from './controllers/window-controller.ts'
import { HoldNudge } from './utils/hold-label.ts'
import { omniCaretOwnsArrow } from './utils/omni-input-rows.ts'
import { KeyboardController } from './controllers/keyboard-controller.ts'
import { FocusController } from './controllers/focus-controller.ts'
import { queryOmniBarInputFromDom } from './utils/focus.ts'
import { InitController } from './controllers/init-controller.ts'
import { SyncController } from './controllers/sync-controller.ts'
import { DeeplinkController } from './controllers/deeplink-controller.ts'
import { QueryController } from './controllers/query-controller.ts'
import { NavigationController } from './controllers/navigation-controller.ts'
import { SettingsController } from './controllers/settings-controller.ts'
import { syncToolSearchPlaceholder } from './utils/tool-search-placeholder.ts'
import {
  buildAutoSettingsAction,
  buildCallerCommandActions,
  mergeCommandPaletteActions,
} from './utils/caller-commands.ts'
import { syncBlurSuppression } from '@nuxyorg/extension-sdk'
import type {
  HoldProgress,
  ListItem,
  OmniInputElement,
  Orchestrator,
  Provider,
  ProviderState,
  ShellConfig,
  Tool,
  ToolPathSegment,
  UsageStats,
} from './types.ts'
import type { OmnibarSection } from './utils/list-results.ts'
import { resolveOmniBarPlaceholder as computeOmniBarPlaceholder } from './utils/omni-bar-placeholder.ts'
import { toolCategory, type HomeOptions } from './utils/home-sections.ts'
import { overflowPaletteActions } from './utils/footer-overflow.ts'
import {
  DEFAULT_HOME_SETTINGS,
  idList,
  sanitizeHomePrefs,
  type HomePrefs,
  type HomeSettings,
} from './utils/home-prefs.ts'
import { buildHomePaletteActions } from './utils/home-palette.ts'
import { collectGlance, glanceChips, type GlanceChip } from './utils/glance.ts'
import {
  captureScrollAnchor,
  holdScroll,
  resolveAnchorTop,
  type ScrollAnchor,
  type ScrollHold,
} from './utils/scroll-restore.ts'
import type { IpcResult, QueryAttachment } from '@nuxyorg/core'
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_SAVE_CHANNEL,
  blobToDataUrl,
  resolveDropAttachment,
  resolvePasteAttachment,
  type AttachSource,
} from './utils/attachments.ts'

const NO_ATTACHMENTS: QueryAttachment[] = []

/** i18n keys for kernel `attachments:save` error codes. */
const ATTACH_ERROR_KEYS: Record<string, string> = {
  TOO_LARGE: 'attachments.errors.tooLarge',
  UNSUPPORTED_IMAGE: 'attachments.errors.unsupported',
  NOT_FOUND: 'attachments.errors.notFound',
}

export type { OmnibarSection }

const EMPTY_SNAPSHOT: ShellBridgeSnapshot = {
  toolActions: [],
  keyActionHints: [],
  omniBarPortal: null,
  footerPortal: null,
  searchPlaceholder: null,
  escapeBreadcrumb: [],
  omniBarLoading: false,
}

/** Retry delay for auto-size measurement while a width transition is running. */
const AUTO_SIZE_RETRY_MS = 120
/** How long after mount/show size and position changes apply without animation. */
const OPEN_SNAP_MS = 500
/** Main screen sizing: width follows the content, height keeps the default. */
const HOME_WINDOW_SIZE: ToolWindowSize = { width: 'auto' }

const DEFAULT_SETTINGS: ShellConfig = {
  windowWidth: 800,
  windowMaxHeight: 600,
  opacity: 1,
  theme: 'dark',
  zoom: '100%',
  font: 'system',
  windowPosition: '1/2, 1/2',
  holdMs: 'long',
}

export interface ExtensionSummary {
  tools: number
  themes: number
  uikit: number
  iconpacks: number
}

export interface ShellCoreState {
  query: string
  savedQuery: string
  /**
   * Path forwarded from a `nuxy://` deeplink (e.g. "extension/com.nuxy.nyaa"),
   * kept separate from query/savedQuery so a deeplink never shows up as text
   * in the visible search box or gets treated as a search filter by the
   * target tool. Consumed by the tool host as `committedQuery` instead of
   * savedQuery when set. Cleared whenever a tool is opened by any other means.
   */
  deeplinkPath: string | null
  /** Origin of `deeplinkPath` (handed to the tool as `deeplinkSource`); null when not set. */
  deeplinkSource: DeeplinkSource | null
  selectedIndex: number
  showOmniBar: boolean
  isInitialLoad: boolean
  copiedId: string | null
  themeStyles: Record<string, string> | null
  settings: ShellConfig
  bridge: ShellBridgeSnapshot
  holdProgress: HoldProgress | null
  /** Footer chip hint whose "Hold" words shimmer after a hold was released too early. */
  holdNudge: string | string[] | null
  extensionSummary: ExtensionSummary | null
  /** Omnibar attachments (pasted/dropped images); see QueryController. */
  attachments: QueryAttachment[]
  /** Last chip selected by Backspace on empty text. */
  attachmentSelected: boolean
  /** Enter sent the query to an orchestrator and its answer is pending (omnibar shows loading). */
  routing: boolean
}

// Keep the old alias for any code that still reads ctrl.state
export type ShellControllerState = ShellCoreState & {
  activeTool: string | null
  showCommandPalette: boolean
  position: { x: number; y: number }
  size: { width: number | null; height: number | null }
  isDraggingState: boolean
  tools: Tool[]
  providers: Provider[]
  orchestrators: Orchestrator[]
  recentToolIds: string[]
  providerStates: Record<string, ProviderState>
  omnibarSections: OmnibarSection[]
  listResults: ListItem[]
  navigableResults: ListItem[]
  providerCardItems: ListItem[]
  isAnyListProviderLoading: boolean
}

export interface ShellControllerRefs {
  container: HTMLElement | null
  input: OmniInputElement | null
  commandPaletteInput: HTMLInputElement | null
  cfg: ShellConfig | null
  /** Mounted `nuxy-tool-host`; its first child is the active tool element. */
  toolHost?: HTMLElement | null
  /** The main screen's scrollable results panel (absent while a tool is open). */
  resultsPanel?: HTMLElement | null
  hasDragged: boolean
  selectionSource: 'type' | 'nav'
  /**
   * Fades the open tool out (bound by the shell view). `returnToShell` awaits it
   * while the tool is still active, so the window keeps the tool's size during
   * the fade and the home height is measured only after the tool is gone.
   */
  playToolExit?: (() => Promise<void>) | null
}

export class ShellController {
  readonly store: Store<ShellCoreState>
  readonly refs: ShellControllerRefs
  readonly t: Translator

  // Sub-controllers — public so shell-view can read them directly
  readonly commandPalette: CommandPaletteController
  readonly tools: ToolController
  readonly providers: ProviderController
  readonly win: WindowController
  readonly query: QueryController
  readonly navigation: NavigationController
  readonly settings: SettingsController

  private readonly _host: ReactiveControllerHost
  private readonly _keyboard: KeyboardController
  private readonly _holdNudge: HoldNudge
  private readonly _focus: FocusController
  private readonly _init: InitController
  private readonly _sync: SyncController
  private readonly _deeplink: DeeplinkController
  private cleanups: Array<() => void> = []
  private copiedTimer: ReturnType<typeof setTimeout> | null = null
  private initialLoadTimer: ReturnType<typeof setTimeout> | null = null
  private _queryDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private _autoSizeRetryPending = false

  // Home page state (see utils/home-sections.ts)
  private _homePrefs: HomePrefs = { pinned: [], hidden: [] }
  private _homeSettings: HomeSettings = { ...DEFAULT_HOME_SETTINGS }
  /** Drilled-in home category; kept while a tool is open so return can restore it. */
  private _activeCategory: ExtensionCategory | null = null
  /** Set while returnToShell waits for the tool's exit fade. */
  private _toolExitPending = false
  /** Set while returnToShell sizes the window; the home height animation stays out. */
  private _returningToShell = false
  /** Results panel scrollTop when the last tool was opened from the main screen. */
  private _homeScrollAnchor: ScrollAnchor | null = null
  private _homeScrollHold: ScrollHold | null = null
  /** Recent order from `recordToolUsed`, held back until the next `resetForShow`. */
  private _pendingRecentToolIds: string[] | null = null
  /** Set while resetForShow resets the selection; the home height animation stays out. */
  private _resettingForShow = false
  /** Set by a compact/expanded switch: follow its query's settled height (`syncHomeFollowHeight`). */
  private _homeFollow: { query: string; height: number } | null = null
  private _homeResizeObserver: ResizeObserver | null = null
  /** See `setFooterVisibleCount`. */
  private _footerVisibleCount: number | null = null
  private _glanceSegments: ListItem[] = []
  private _glanceGeneration = 0
  /** Public `attention` broadcasts from tools (e.g. HA problems). */
  private _attention: Record<string, boolean> = {}

  constructor(private onUpdate: () => void) {
    this._host = {
      addController: () => {},
      removeController: () => {},
      requestUpdate: () => this.onUpdate(),
      updateComplete: Promise.resolve(true),
    }

    this.commandPalette = new CommandPaletteController(this._host)
    this.win = new WindowController(this._host)
    this.query = new QueryController(this._host)
    this.navigation = new NavigationController(this._host)
    this.settings = new SettingsController(this._host)
    this.tools = new ToolController(this._host, {
      onToolChange: (toolId) => {
        const manifest = toolId ? this.tools.tools.find((t) => t.id === toolId)?.manifest : null
        // Any path that leaves an auto-sized tool (returnToShell, shell-reset, tool switch)
        // must drop its size so layout and centering fall back to windowWidth/MaxHeight.
        if (!manifest?.behavior?.windowSize && this.win.toolSize) {
          const fromW = this.refs.container?.offsetWidth ?? 0
          const hadWidth = this.win.toolSize.width != null && fromW > 0
          this.win.setToolSize(null)
          // A leftover height spring would pin layout/centering to the tool's height.
          if (toolId === null) {
            this.win.cancelHeightAnimation()
            this.win.cancelWidthAnimation()
          } else if (hadWidth) {
            // Leaving the main-screen auto width for a regular tool: spring the width
            // with the position (same frame, same spring) so the window stays anchored.
            // A CSS width transition (300 ms) against the position spring (~600 ms)
            // made the window overshoot to one side and then slide back.
            const toW = this.store.getState().settings.windowWidth ?? 800
            this.win.animateToWidth(toW, fromW)
            this._sync?.updatePosition(true, undefined, toW)
          } else {
            // Paths like shell-reset do not recenter by themselves; do it once the
            // default layout has rendered.
            requestAnimationFrame(() => this._sync?.updatePosition(true))
          }
        }
        syncBlurSuppression(toolId, manifest)
        window.core?.shell?.resetToolState({ clearSearchPlaceholder: toolId === null })
        if (toolId) {
          syncToolSearchPlaceholder(toolId, () => this.tools.activeTool === toolId)
        }
        this.providers.sync(
          this.store.getState().savedQuery,
          toolId,
          this.tools.tools,
          this.tools.recentToolIds,
          this.tools.usageStats
        )
      },
    })
    this.providers = new ProviderController(this._host)
    this.providers.setHomeOptionsGetter(() => this._homeOptions())
    const t = (): Translator | undefined => this.t
    this.providers.setAttachmentsGetter(() => ({
      attachments: this.query.attachments,
      // Lazy: only translated when a typed image path offers the "Use as attachment" row.
      get useAsAttachmentLabel() {
        return t()?.t('attachments.useAsAttachment') || undefined
      },
    }))

    this.store = createStore<ShellCoreState>({
      query: '',
      savedQuery: '',
      deeplinkPath: null,
      deeplinkSource: null,
      selectedIndex: -1,
      showOmniBar: true,
      isInitialLoad: true,
      copiedId: null,
      themeStyles: null,
      settings: DEFAULT_SETTINGS,
      bridge: EMPTY_SNAPSHOT,
      holdProgress: null,
      holdNudge: null,
      extensionSummary: null,
      attachments: [],
      attachmentSelected: false,
      routing: false,
    })
    ;(this._host as any).store = this.store

    this.refs = {
      container: null,
      input: null,
      commandPaletteInput: null,
      cfg: null,
      hasDragged: false,
      selectionSource: 'type',
    }

    this.t = createTranslator(SHELL_EXT_ID, () => this.onUpdate())
    this.store.subscribe(() => this.onUpdate())

    // Wire up focused sub-controllers
    this._holdNudge = new HoldNudge({
      onChange: (hint) => this.store.setState({ holdNudge: hint }),
      toast: (message) => window.UI?.toast?.(message, { type: 'warning' }),
      t: this.t.t,
    })
    this._keyboard = new KeyboardController({
      isCommandPaletteOpen: () => this.commandPalette.showCommandPalette,
      isToolActive: () => this.tools.activeTool !== null,
      toggleCommandPalette: () => this.toggleCommandPalette(),
      closeCommandPalette: () => this.closeCommandPalette(),
      returnToShell: () => this.returnToShell(),
      clearQueryAndEsc: () => this.handleEscape(),
      setHoldProgress: (progress) => {
        if (progress) this._holdNudge.clear()
        this.store.setState({ holdProgress: progress })
      },
      getHoldMs: () => resolveHoldMs(this.store.getState().settings.holdMs),
      hasCommandPaletteActions: () => this.commandPaletteActions().length > 0,
      hasActiveToolSettings: () => this._activeToolSettingsDeeplink() !== null,
      openActiveToolSettings: () => {
        const deeplink = this._activeToolSettingsDeeplink()
        if (deeplink) void window.core?.deeplink?.dispatch?.(deeplink)
      },
      onHoldReleasedEarly: (action) => this._holdNudge.releasedEarly(action),
    })

    this._focus = new FocusController({
      isCommandPaletteOpen: () => this.commandPalette.showCommandPalette,
      getOmniBarInput: () => this.refs.input,
      getCommandPaletteInput: () => this.refs.commandPaletteInput,
      isOmniBarEnabled: () => this.store.getState().showOmniBar,
    })

    this._init = new InitController({
      getActiveTool: () => this.tools.activeTool,
      applySettings: (s) => this._applySettings(s),
      setTools: (tools) => {
        this.tools.setTools(tools)
        this.providers.setInstalledTools(tools)
      },
      setProviders: (providers) => this.providers.setProviders(providers),
      setOrchestrators: (orchestrators) => this.tools.setOrchestrators(orchestrators),
      setRecentToolIds: (ids) => this.tools.setRecentToolIds(ids),
      setUsageStats: (stats) => this.tools.setUsageStats(stats),
      setThemeStyles: (styles) => this.store.setState({ themeStyles: styles }),
      setExtensionSummary: (summary) => this.store.setState({ extensionSummary: summary }),
      setCfg: (cfg) => {
        this.refs.cfg = { ...(this.refs.cfg ?? {}), ...cfg }
      },
      recompute: () => this._recompute(),
      syncProviders: () => this._syncProviders(),
    })

    this._sync = new SyncController({
      getContainer: () => this.refs.container,
      getInput: () => this.refs.input,
      getCommandPaletteInput: () => this.refs.commandPaletteInput,
      getCfg: () => this.refs.cfg,
      getSettings: () => this.store.getState().settings,
      getSize: () => this.win.effectiveSize,
      getActiveTool: () => this.tools.activeTool,
      // The target, not the current value: a reposition mid-spring (e.g. a width re-fit)
      // must keep centering on the final height, or it cancels the recenter.
      getSpringHeight: () => this.win.springHeightTarget,
      getPlacedY: () => this.win.placedTargetY,
      setCfg: (cfg) => {
        this.refs.cfg = { ...(this.refs.cfg ?? {}), ...cfg }
      },
      hasDragged: () => this.refs.hasDragged,
      setHasDragged: (val) => {
        this.refs.hasDragged = val
      },
      setDragging: (val) => this.win.setDragging(val),
      animatePosition: (pos) => this.win.animatePosition(pos),
      setBridge: (snapshot) => this.store.setState({ bridge: snapshot }),
      getEmptyBridge: () => EMPTY_SNAPSHOT,
      resetTool: () => this.resetForShow(),
      onWindowShow: () => this.beginShow(),
      closeCommandPalette: () => this.commandPalette.close(),
      clearProviderStates: () => this.providers.clearProviderStates(),
      syncProviders: () => this._syncProviders(),
      recompute: () => this._recompute(),
      returnToShell: () => this.returnToShell(),
      applySettings: (s) => this._applySettings(s),
      ensureShellFocus: () => this.ensureShellFocus(),
    })

    this._deeplink = new DeeplinkController({
      openTool: (toolId, path, source) => this.openToolFromDeeplink(toolId, path, source),
      getTools: () => this.tools.tools,
    })
  }

  ensureShellFocus(): void {
    const resolved = queryOmniBarInputFromDom()
    if (resolved) this.refs.input = resolved
    this._focus.ensureShellFocus()
  }

  bindOmniBarInput(input: OmniInputElement | null): void {
    this._focus.bindOmniInput(input)
  }

  // Merged state view for backward-compat with shell-view
  get state(): ShellControllerState {
    const core = this.store.getState()
    return {
      ...core,
      query: this.query.query,
      savedQuery: this.query.savedQuery,
      selectedIndex: this.navigation.selectedIndex,
      activeTool: this.tools.activeTool,
      showCommandPalette: this.commandPalette.showCommandPalette,
      position: this.win.position,
      size: this.win.size,
      isDraggingState: this.win.isDraggingState,
      tools: this.tools.tools,
      providers: this.providers.providers,
      orchestrators: this.tools.orchestrators,
      recentToolIds: this.tools.recentToolIds,
      providerStates: this.providers.providerStates,
      omnibarSections: this.providers.omnibarSections,
      listResults: this.providers.listResults,
      navigableResults: this.providers.navigableResults,
      providerCardItems: this.providers.providerCardItems,
      isAnyListProviderLoading: this.providers.isAnyListProviderLoading,
    }
  }

  connect(): void {
    this._init.load()
    this._sync.bindBridge()
    this._sync.bindSync()
    this._keyboard.bind()
    this._focus.bind()
    this._deeplink.bind()
    this._bindQuerySelectionSync()
    this._bindOmniBarControl()
    this._bindOpenTool()
    this._bindPositionClamp()
    this._bindHomeSettings()
    this._bindHomeHeightAnimation()
    this._bindAttentionBroadcasts()
    this.loadHomePrefs()
    this.providers.recompute(this.tools.tools, '', this.tools.recentToolIds, this.tools.usageStats)
    this._beginOpenWithoutMotion()
  }

  /**
   * Fresh start on show (`shell-reset`): close the tool and reset the query. The window
   * is already visible, so the main screen must appear at its fitted width and place —
   * not transition to windowWidth and then spring down to the auto width.
   */
  resetForShow(): void {
    this._beginOpenWithoutMotion()
    // The selection reset is not a user move: the cap change applies at once.
    this._resettingForShow = true
    try {
      this.tools.setActiveTool(null)
      this._activeCategory = null
      this._applyPendingRecentToolIds()
      this.query.reset()
      this.navigation.reset()
      this.store.setState({
        showOmniBar: true,
      })
      this._syncProviders()
      this._recompute()
    } finally {
      this._resettingForShow = false
    }
  }

  /**
   * Window shown (`window:show`, before the async `shell-reset`): from the first frame,
   * size/position changes jump. Hidden windows render no frames, so CSS transitions
   * started while hidden (e.g. a re-fit on a background update) would otherwise play
   * now — finish them at their end value.
   */
  beginShow(): void {
    this._beginOpenWithoutMotion()
    // resume-session gets no shell-reset; on the main screen, show the new Recent now.
    if (!this.tools.activeTool) this._applyPendingRecentToolIds()
    const container = this.refs.container
    if (container && typeof container.getAnimations === 'function') {
      for (const a of container.getAnimations()) a.finish()
    }
  }

  /** Ends the no-motion open window early (the user started interacting). */
  private _endOpenWithoutMotion(): void {
    this.win.snapMotionFor(0)
    if (this.initialLoadTimer) {
      clearTimeout(this.initialLoadTimer)
      this.initialLoadTimer = null
    }
    if (this.store.getState().isInitialLoad) this.store.setState({ isInitialLoad: false })
  }

  /** For OPEN_SNAP_MS: no CSS size transitions, and width/position springs jump. */
  private _beginOpenWithoutMotion(): void {
    this.win.snapMotionFor(OPEN_SNAP_MS)
    this.store.setState({ isInitialLoad: true })
    if (this.initialLoadTimer) clearTimeout(this.initialLoadTimer)
    this.initialLoadTimer = setTimeout(() => {
      this.initialLoadTimer = null
      this.store.setState({ isInitialLoad: false })
    }, OPEN_SNAP_MS)
  }

  disconnect(): void {
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    if (this.initialLoadTimer) clearTimeout(this.initialLoadTimer)
    if (this._queryDebounceTimer !== null) clearTimeout(this._queryDebounceTimer)
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this._keyboard.destroy()
    this._holdNudge.clear()
    this._focus.destroy()
    this._init.destroy()
    this._sync.destroy()
    this._deeplink.destroy()
    this.t.destroy()
    window.core?.shell?.resetToolState()
  }

  get activeToolName(): string | null {
    return this.tools.activeToolName
  }

  /**
   * Omnibar breadcrumb: the tools that led here, the active one, then its inner
   * screens (the active Escape action's `breadcrumb`) when Esc would not close it.
   */
  get activeToolPath(): ToolPathSegment[] {
    const tools = this.tools.toolPath
    if (!tools.length) return tools
    const screens = this.store.getState().bridge.escapeBreadcrumb ?? []
    return [...tools, ...screens.map((name) => ({ name, screen: true }))]
  }

  get activeToolPlaceholder(): string | null {
    return this.tools.activeToolPlaceholder
  }

  get activeToolOmniBarPosition(): 'top' | 'bottom' {
    return this.tools.activeToolOmniBarPosition
  }

  resolveOmniBarPlaceholder(): string {
    if (!this.tools.activeTool && this.query.attachments.length > 0) {
      return this.t.t('attachments.placeholder')
    }
    return computeOmniBarPlaceholder(
      this.store.getState().bridge,
      this.activeToolName,
      this.activeToolPlaceholder,
      this.t.t
    )
  }

  /**
   * Ctrl+K palette entries: the active tool's `bridge.toolActions` merged
   * with that tool's manifest `caller.commands` (see
   * `extensions/shell/utils/caller-commands.ts`). Caller commands are scoped
   * to the owning extension — only visible while that tool is active.
   */
  commandPaletteActions(): import('@nuxyorg/core').ShellAction[] {
    if (!this.tools.activeTool) return this._homePaletteActions()
    const callerActions = buildCallerCommandActions(this.tools.tools, this.tools.activeTool)
    const autoSettingsAction = buildAutoSettingsAction(
      this.tools.tools,
      this.tools.activeTool,
      this.t.t
    )
    const { toolActions, keyActionHints } = this.store.getState().bridge
    const merged = mergeCommandPaletteActions(toolActions, [
      ...callerActions,
      ...autoSettingsAction,
    ])
    if (this._footerVisibleCount === null) return merged
    return [...merged, ...overflowPaletteActions(keyActionHints, this._footerVisibleCount, merged)]
  }

  /** Status-bar chips that fit in one line (null = all); the rest move to Ctrl+K. */
  get footerVisibleCount(): number | null {
    return this._footerVisibleCount
  }

  setFooterVisibleCount(count: number | null): void {
    if (count === this._footerVisibleCount) return
    this._footerVisibleCount = count
    this.onUpdate()
  }

  // ── Home page ────────────────────────────────────────────────────────────

  get homePrefs(): HomePrefs {
    return this._homePrefs
  }

  get homeSettings(): HomeSettings {
    return this._homeSettings
  }

  /** Drilled-in category on the empty home page, or `null` at the root. */
  get activeCategory(): ExtensionCategory | null {
    return this._activeCategory
  }

  /**
   * Footer chips while a category is open: Esc / Backspace / ← go back to the root.
   */
  get homeStatusHints(): ShellAction[] {
    if (!this._activeCategory || this.tools.activeTool) return []
    return [
      {
        id: 'home:back',
        label: this.t.t('home.back') || 'Back',
        hint: ['Esc', '⌫', '←'],
        showInMenu: false,
        handler: () => this.exitCategory(),
      },
    ]
  }

  /**
   * Glance texts for the right side of the status bar: only on the empty home
   * page while nothing is selected (it is info, never a selectable row).
   */
  get footerGlance(): string[] {
    return this.footerGlanceChips.map((c) => c.text)
  }

  /** `footerGlance` with the icon + short value used by the compact status bar. */
  get footerGlanceChips(): GlanceChip[] {
    if (!this._homeSettings.homeGlance || !this._isHome()) return []
    if (this.store.getState().selectedIndex >= 0) return []
    return glanceChips(this._glanceSegments, this.providers.providers)
  }

  /** Loads pinned/hidden tools and the home settings from the shell backend. */
  loadHomePrefs(): void {
    window.core?.ipc
      ?.invoke(SHELL_EXT_ID, 'getHomePrefs', {})
      .then((res: unknown) => {
        const r = res as {
          success: boolean
          data?: HomePrefs & Partial<HomeSettings>
        } | null
        if (!r?.success || !r.data) return
        this._homePrefs = sanitizeHomePrefs(r.data)
        this.setHomeSettings({
          ...(typeof r.data.showHidden === 'boolean' ? { showHidden: r.data.showHidden } : {}),
          ...(typeof r.data.homeGlance === 'boolean' ? { homeGlance: r.data.homeGlance } : {}),
          ...(typeof r.data.homeAutoWidth === 'boolean'
            ? { homeAutoWidth: r.data.homeAutoWidth }
            : {}),
          ...(Array.isArray(r.data.glanceHidden)
            ? { glanceHidden: idList(r.data.glanceHidden) }
            : {}),
          ...(Array.isArray(r.data.glanceOrder) ? { glanceOrder: idList(r.data.glanceOrder) } : {}),
        })
      })
      .catch((err) => logCaughtError(SHELL_EXT_ID, err, 'getHomePrefs'))
  }

  /** Applies new pinned/hidden lists, keeps the selection on `focusId`, persists them. */
  applyHomePrefs(prefs: HomePrefs, focusId?: string): void {
    const prevItem = this._selectedItem()
    this._homePrefs = prefs
    this._recompute()
    if (focusId) this._selectAfterPrefsChange(focusId, prevItem)
    void Promise.resolve(
      window.core?.ipc?.invoke(SHELL_EXT_ID, 'setHomePrefs', {
        pinned: prefs.pinned,
        hidden: prefs.hidden,
      })
    ).catch((err) => logCaughtError(SHELL_EXT_ID, err, 'setHomePrefs'))
  }

  setHomeSettings(next: Partial<HomeSettings>): void {
    const prev = this._homeSettings
    this._homeSettings = { ...prev, ...next }
    if (!this._homeSettings.homeGlance) {
      this._glanceGeneration++
      this._glanceSegments = []
    }
    this._recompute()
    const changed = (key: 'glanceHidden' | 'glanceOrder') =>
      next[key] !== undefined && next[key]!.join('\n') !== prev[key].join('\n')
    const sourcesChanged = changed('glanceHidden') || changed('glanceOrder')
    if (this._homeSettings.homeGlance && (!prev.homeGlance || sourcesChanged)) {
      this._refreshGlance()
    }
    if (prev.homeAutoWidth !== this._homeSettings.homeAutoWidth) this._applyHomeAutoWidthSetting()
  }

  /** "Fit main screen width" toggled: fit now, or spring a fitted main screen back. */
  private _applyHomeAutoWidthSetting(): void {
    if (this.tools.activeTool) return
    if (this._homeSettings.homeAutoWidth) {
      this.syncHomeAutoSize()
      return
    }
    if (this.win.toolSize?.width == null) return
    const fromW = this.refs.container?.offsetWidth ?? 0
    const toW = this.store.getState().settings.windowWidth ?? 800
    this.win.setToolSize(null)
    if (fromW > 0) this.win.animateToWidth(toW, fromW)
    this._sync.updatePosition(true, undefined, toW)
  }

  /** Re-renders the home page (window hide / shell reset). */
  resetHomeState(): void {
    this._recompute()
  }

  private _isHome(): boolean {
    return (
      !this.tools.activeTool &&
      this.store.getState().savedQuery.trim().length === 0 &&
      this.query.attachments.length === 0
    )
  }

  // ── Attachments ──────────────────────────────────────────────────────────

  /** Attachments handed to the active tool (`NuxyToolElement.attachments`); empty on the shell. */
  get toolAttachments(): QueryAttachment[] {
    return this.tools.activeTool ? this.query.attachments : NO_ATTACHMENTS
  }

  /**
   * Stores an image via the kernel (`attachments:save`) and adds it as a chip.
   * On the shell screen, or inside a tool whose manifest accepts images
   * (`providerAccepts`), which then receives it via `toolAttachments`.
   * Returns true on success.
   */
  async attach(source: AttachSource, options: { clearText?: boolean } = {}): Promise<boolean> {
    if (!this._canAttach()) return false
    const toolAtStart = this.tools.activeTool
    let payload: Record<string, unknown>
    if ('file' in source) {
      if (source.file.size > ATTACHMENT_MAX_BYTES) {
        this._attachError('TOO_LARGE')
        return false
      }
      try {
        payload = { dataUrl: await blobToDataUrl(source.file) }
      } catch (err) {
        logCaughtError(SHELL_EXT_ID, err, 'attachments:read')
        this._attachError('READ_FAILED')
        return false
      }
    } else {
      payload = { ...source }
    }

    let res: IpcResult | null = null
    try {
      res = (await window.core?.ipc?.invoke(
        'kernel',
        ATTACHMENTS_SAVE_CHANNEL,
        payload
      )) as IpcResult | null
    } catch (err) {
      logCaughtError(SHELL_EXT_ID, err, ATTACHMENTS_SAVE_CHANNEL)
    }
    if (!res?.success || !res.data) {
      const code = res && !res.success ? res.code : undefined
      if (code !== 'NO_IMAGE') this._attachError(code)
      return false
    }
    // The screen changed while the kernel was saving: drop it rather than attach elsewhere.
    if (this.tools.activeTool !== toolAtStart) return false

    this.query.addAttachment(res.data as QueryAttachment)
    if (options.clearText) this.query.handleChange('')
    this._afterAttachmentsChange()
    return true
  }

  /** Omnibar paste: an image (see `resolvePasteAttachment`) becomes a chip instead of text. */
  handlePaste(e: ClipboardEvent): void {
    if (!this._canAttach() || !e.clipboardData) return
    const source = resolvePasteAttachment(e.clipboardData)
    if (!source) return
    e.preventDefault()
    void this.attach(source)
  }

  handleDragOver(e: DragEvent): void {
    if (!this._canAttach() || !e.dataTransfer) return
    const types = Array.from(e.dataTransfer.types ?? [])
    if (!types.includes('Files') && !types.includes('text/uri-list')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  /** Dropping an image file on the omnibar goes through the same path as paste. */
  handleDrop(e: DragEvent): void {
    if (!this._canAttach() || !e.dataTransfer) return
    const source = resolveDropAttachment(e.dataTransfer)
    if (!source) return
    e.preventDefault()
    void this.attach(source)
  }

  /** Attachments are taken on the shell screen and by tools that accept images. */
  private _canAttach(): boolean {
    return !this.tools.activeTool || this.tools.activeToolAccepts('image')
  }

  /** Removes the last chip (second Backspace on empty text). */
  removeLastAttachment(): void {
    this.query.removeLastAttachment()
    this._afterAttachmentsChange()
  }

  clearAttachments(): void {
    this.query.clearAttachments()
    this._afterAttachmentsChange()
  }

  /**
   * Esc on the shell screen. With an attachment: clear the text first, then the
   * chips, and only then hide. Inside a home category: go back to the root.
   * Otherwise: clear everything and hide.
   */
  handleEscape(): void {
    if (this.query.attachments.length > 0) {
      if (this.store.getState().savedQuery !== '' || this.query.query !== '') {
        this.query.handleChange('')
        this.navigation.reset()
        this._syncProviders()
        this._recompute()
      } else {
        this.clearAttachments()
      }
      return
    }
    if (this._activeCategory) {
      this.exitCategory()
      return
    }
    this.query.reset()
    this.navigation.reset()
    this.providers.clearProviderStates()
    this._syncProviders()
    this._recompute()
    window.core?.window?.esc?.()
  }

  private _afterAttachmentsChange(): void {
    // Adding/removing a chip changes the results like a new query does (the text stays the
    // same): end the compact/expanded follow so the window keeps its place.
    this._homeFollow = null
    this._glanceGeneration++
    this.refs.selectionSource = 'type'
    this.navigation.reset()
    this.providers.clearProviderStates()
    this._syncProviders()
    this._recompute()
  }

  private _attachError(code?: string): void {
    const key = (code && ATTACH_ERROR_KEYS[code]) || 'attachments.errors.failed'
    window.UI?.toast?.(this.t.t(key), { type: 'error' })
  }

  private _homeOptions(): HomeOptions {
    return {
      pinned: this._homePrefs.pinned,
      hidden: this._homePrefs.hidden,
      showHidden: this._homeSettings.showHidden,
      activeCategory: this._activeCategory,
      t: (key, vars, count) => this.t.t(key, vars, count),
      attention: this._attention,
    }
  }

  /** Enter a home category (Omarchy-style drill-in). */
  enterCategory(category: ExtensionCategory): void {
    if (this._activeCategory === category) return
    // List content swaps; don't spring the window height or slide the highlight.
    this._stopHomeContentMotion()
    this._activeCategory = category
    this._recompute()
    this.refs.selectionSource = 'nav'
    this.navigation.setSelectedIndex(this.providers.navigableResults.length > 0 ? 0 : -1)
  }

  /** Leave the drilled-in category and reselect its root row. */
  exitCategory(): void {
    const leaving = this._activeCategory
    if (!leaving) return
    this._stopHomeContentMotion()
    this._activeCategory = null
    this._recompute()
    this.refs.selectionSource = 'nav'
    const index = this.providers.navigableResults.findIndex(
      (r) => r.kind === 'category' && r.category === leaving
    )
    this.navigation.setSelectedIndex(index)
  }

  /** Drop height-follow and any in-flight height spring (category drill-in swaps). */
  private _stopHomeContentMotion(): void {
    this._homeFollow = null
    this.win.cancelHeightAnimation()
  }

  /** Typing (or filling the omnibar) leaves the category view so clear → root. */
  private _leaveCategoryForSearch(): void {
    this._activeCategory = null
  }

  private _selectedItem(): ListItem | null {
    const index = this.navigation.selectedIndex
    return index >= 0 ? (this.providers.navigableResults[index] ?? null) : null
  }

  private _homePaletteActions(): import('@nuxyorg/core').ShellAction[] {
    const item = this._selectedItem()
    const tool = item ? this.tools.tools.find((t) => t.id === item.id) : undefined
    return buildHomePaletteActions({
      item: tool ? item : null,
      prefs: this._homePrefs,
      hasSettings: Boolean(tool?.manifest.entry?.settings),
      t: this.t.t,
      onChange: (prefs, focusId) => this.applyHomePrefs(prefs, focusId),
      openSettings: (toolId) => {
        void window.core?.deeplink?.dispatch?.(`nuxy://settings/extension/${toolId}`)
      },
    })
  }

  /**
   * After pin/move/hide, keep the cursor on the same tool: in the pinned section
   * when it is pinned now, else in the section it was in, else the nearest row.
   */
  private _selectAfterPrefsChange(focusId: string, prevItem: ListItem | null): void {
    const results = this.providers.navigableResults
    const prevIndex = this.navigation.selectedIndex
    const pinned = this._homePrefs.pinned.includes(focusId)
    const find = (pred: (r: ListItem) => boolean) => results.findIndex(pred)
    let index = pinned ? find((r) => r.id === focusId && r.homeSection === 'pinned') : -1
    if (index < 0 && prevItem) {
      index = find((r) => r.id === focusId && r.homeSection === prevItem.homeSection)
    }
    if (index < 0) index = find((r) => r.id === focusId)
    if (index < 0) index = Math.min(prevIndex, results.length - 1)
    this.refs.selectionSource = 'nav'
    this.navigation.setSelectedIndex(index)
  }

  /** Re-collects glance segments for the home page (stale answers are dropped). */
  private _refreshGlance(): void {
    if (!this._homeSettings.homeGlance || !this._isHome()) return
    const invoke = window.core?.ipc?.invoke
    if (!invoke) return
    const generation = ++this._glanceGeneration
    const { glanceHidden, glanceOrder } = this._homeSettings
    const hidden = new Set(glanceHidden)
    // Saved order first; sources missing from it keep their provider order after.
    const rank = (id: string) => {
      const i = glanceOrder.indexOf(id)
      return i < 0 ? glanceOrder.length : i
    }
    const sources = this.providers.providers
      .filter((p) => !hidden.has(p.id))
      .map((p, i) => ({ p, i }))
      .sort((a, b) => rank(a.p.id) - rank(b.p.id) || a.i - b.i)
      .map(({ p }) => p)
    void collectGlance(sources, (id, ch, payload) =>
      Promise.resolve(window.core.ipc.invoke(id, ch, payload))
    )
      .then((segments) => {
        if (generation !== this._glanceGeneration) return
        this._glanceSegments = segments
        this._recompute()
      })
      .catch((err) => logCaughtError(SHELL_EXT_ID, err, 'glance'))
  }

  /** Tools that broadcast public `attention` (e.g. HA problems) update the tool-list dot. */
  private _bindAttentionBroadcasts(): void {
    void window.core?.ipc
      .invoke('kernel', 'listPublicBroadcasts', {})
      .then((raw) => {
        const res = raw as { success?: boolean; data?: unknown } | undefined
        const data = res?.data
        if (!res?.success || !data || typeof data !== 'object') return
        for (const [extId, channels] of Object.entries(data as Record<string, unknown>)) {
          if (!Array.isArray(channels) || !channels.includes('attention')) continue
          const off = window.core?.ipc.on(
            extId,
            'attention',
            (payload) => {
              const active =
                !!payload &&
                typeof payload === 'object' &&
                (payload as { active?: unknown }).active === true
              if (this._attention[extId] === active) return
              this._attention = { ...this._attention, [extId]: active }
              this._recompute()
            },
            { subscriberExtId: SHELL_EXT_ID }
          )
          if (off) this.cleanups.push(off)
        }
      })
      .catch(() => {
        /* kernel may be unavailable in unit tests */
      })
  }

  /** Home settings (`showHiddenTools`, `homeGlance`, …) changed in the Settings tool. */
  private _bindHomeSettings(): void {
    const off = window.core?.events?.on('extension-settings-updated', (detail) => {
      const d = detail as { extId?: string; values?: Record<string, unknown> } | undefined
      if (d?.extId !== SHELL_EXT_ID || !d.values) return
      const next: Partial<HomeSettings> = {}
      if (typeof d.values.showHiddenTools === 'boolean') next.showHidden = d.values.showHiddenTools
      if (typeof d.values.homeGlance === 'boolean') next.homeGlance = d.values.homeGlance
      if (typeof d.values.homeAutoWidth === 'boolean') next.homeAutoWidth = d.values.homeAutoWidth
      if (Array.isArray(d.values.glanceHidden)) next.glanceHidden = idList(d.values.glanceHidden)
      if (Array.isArray(d.values.glanceOrder)) next.glanceOrder = idList(d.values.glanceOrder)
      this.setHomeSettings(next)
    })
    if (off) this.cleanups.push(off)
  }

  /** Settings deeplink for the active tool, or null when it declares no settings. */
  private _activeToolSettingsDeeplink(): string | null {
    const activeToolId = this.tools.activeTool
    if (!activeToolId) return null
    const tool = this.tools.tools.find((t) => t.id === activeToolId)
    if (!tool?.manifest.entry?.settings) return null
    return `nuxy://settings/extension/${activeToolId}`
  }

  setQuery(val: string): void {
    this.query.setQuery(val)
  }

  setSavedQuery(val: string): void {
    if (val.trim().length > 0) this._leaveCategoryForSearch()
    this.query.setSavedQuery(val)
    this._syncProviders()
    this._recompute()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    this.navigation.setSelectedIndex(index)
  }

  setActiveTool(toolId: string | null): void {
    this.tools.setActiveTool(toolId)
    this._syncProviders()
    this._recompute()
  }

  handleQueryChange(val: string): void {
    this.refs.selectionSource = 'type'
    // Any typing leaves drill-in so clearing the query returns to the root home.
    this._leaveCategoryForSearch()
    this.query.handleChange(val)
    this.navigation.reset()
    this._recompute()
    this._syncActionProviders()
    if (this._queryDebounceTimer !== null) clearTimeout(this._queryDebounceTimer)
    this._queryDebounceTimer = setTimeout(() => {
      this._queryDebounceTimer = null
      this._syncListProviders()
    }, 200)
  }

  handleCopy(id: string): void {
    this.store.setState({ copiedId: id })
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    this.copiedTimer = setTimeout(() => this.store.setState({ copiedId: null }), 1200)
  }

  /**
   * Opens a tool. `via: 'nested'` keeps the active tool as its parent (shown in
   * the omnibar path, returned to on Esc); `via: 'back'` returns to that parent.
   */
  openTool(toolId: string, initialQuery = '', via: 'top' | 'nested' | 'back' = 'top'): void {
    const queryBeforeOpen = this.store.getState().savedQuery
    this._homeScrollHold?.cancel()
    this._homeScrollHold = null
    // Leaving the main screen: remember where its results panel was scrolled, so
    // Esc back lands on the same spot. A filtered list is not what returns, so skip it.
    if (!this.tools.activeTool) {
      const panel = this.refs.resultsPanel
      this._homeScrollAnchor =
        // savedQuery is what was typed; query mirrors the selected row's title while arrowing.
        panel && this.query.savedQuery === '' && this.query.attachments.length === 0
          ? captureScrollAnchor(panel, getZoom())
          : null
    }
    const container = this.refs.container
    const autoSized = this._toolWindowSizeSpec(toolId) !== null
    if (container && !this.refs.hasDragged) {
      const fromH = container.offsetHeight
      // Only record resting height when not mid-animation (e.g. switching tools)
      if (!this.win.isAnimatingHeight && !this.tools.activeTool) {
        this.win.recordRestingHeight(fromH)
      }
      // Leaving the main-screen auto width (no tool open yet).
      const fromW = container.offsetWidth
      const fromHomeWidth = !this.tools.activeTool && this.win.toolSize?.width != null && fromW > 0
      // Auto-sized tools hold the current size until their content is measured
      // (syncToolAutoSize), instead of jumping to windowWidth/windowMaxHeight first.
      this.win.setToolSize(
        autoSized ? { width: fromHomeWidth ? fromW : null, height: fromH } : null
      )
      if (!autoSized) {
        const settings = this.store.getState().settings
        const targetH = settings.windowMaxHeight ?? 600
        const targetW = settings.windowWidth ?? 800
        // Width, height and position springs start together so the window stays
        // anchored (a CSS width transition finished long before the position spring).
        if (fromHomeWidth) this.win.animateToWidth(targetW, fromW)
        this.win.animateToHeight(targetH, fromH)
        this._sync.updatePosition(true, targetH, fromHomeWidth ? targetW : undefined)
      }
    }
    this.store.setState({ deeplinkPath: null, deeplinkSource: null })
    if (via === 'nested') this.tools.pushTool(toolId, queryBeforeOpen)
    else if (via === 'back') this.tools.popTool()
    else this.tools.setActiveTool(toolId)
    this.query.handleChange(initialQuery)
    this.navigation.reset()
    this.providers.clearProviderStates()
    if (via !== 'back') this._recordToolUsed(toolId, queryBeforeOpen)
    this._syncProviders()
    this._recompute()
  }

  /**
   * Opens a tool from a `nuxy://` deeplink. Unlike `openTool`, the path is
   * forwarded as `deeplinkPath` (consumed by the tool host as
   * `committedQuery`) rather than as the live search query — a deeplink path
   * like "extension/com.nuxy.nyaa" is not a search string and must not show
   * up in the visible search box or be applied as a filter by the tool.
   */
  openToolFromDeeplink(toolId: string, path: string, source: DeeplinkSource): void {
    // A tool handing off to another (Nyaa → qBittorrent) keeps itself as the
    // parent: breadcrumb shows both and Esc returns to it. OS / browser links
    // (external) start a fresh path.
    const nested = source === 'internal' && this.tools.activeTool !== null
    this.openTool(toolId, '', nested ? 'nested' : 'top')
    this.store.setState({ deeplinkPath: path, deeplinkSource: source })
  }

  /**
   * `core.shell.openTool(toolId, query)` from a tool/extension frontend. Unknown ids
   * are ignored. Opened from inside a tool, that tool stays as its parent.
   */
  openToolFromApi(toolId: string, query = ''): void {
    if (!this.tools.tools.some((t) => t.id === toolId)) return
    this.openTool(toolId, query, this.tools.activeTool ? 'nested' : 'top')
  }

  /**
   * Secondary action (Shift+Enter) on a provider item: open `item.openTool`
   * (default: the provider's own tool) with `item.toolQuery`. Returns false
   * when there is no matching tool.
   */
  openItemTool(item: ListItem): boolean {
    const toolId = this.itemToolId(item)
    if (!toolId) return false
    this.openTool(toolId, item.toolQuery ?? '')
    return true
  }

  /** Tool a provider item can be opened in with Shift+Enter, or null. */
  itemToolId(item: ListItem | undefined): string | null {
    if (!item?.providerId) return null
    const toolId = item.openTool ?? item.providerId
    return this.tools.tools.some((t) => t.id === toolId) ? toolId : null
  }

  async handleItemClick(item: ListItem): Promise<void> {
    if (item.kind === 'category' && item.category) {
      this.enterCategory(item.category)
      return
    }
    if (item.kind === 'attach') {
      if (item.value) await this.attach({ path: String(item.value) }, { clearText: true })
      return
    }
    if (item.execute) {
      try {
        // Route to the provider that produced the item; legacy items use `id === extId`.
        const res = await window.core.ipc.invoke(
          item.providerId ?? item.id,
          item.execute.channel,
          item.execute.payload,
          { callerExtId: SHELL_EXT_ID }
        )
        const r = res as {
          success: boolean
          data?: { toolId?: string; query?: string; hide?: boolean }
        } | null
        if (r?.success && r.data?.toolId) {
          this.openTool(r.data.toolId, r.data.query || '')
        } else if (r?.success && r.data?.hide) {
          // Fire-and-forget actions (e.g. "remind me in 10 min") close the launcher.
          window.core?.window?.hide?.()
        }
      } catch (e) {
        console.error('Failed to execute item action:', e)
      }
    } else if (item.isTool) {
      this.openTool(item.id, (item as ListItem & { initialQuery?: string }).initialQuery || '')
    } else if (item.value != null && String(item.value) !== '') {
      navigator.clipboard
        .writeText(String(item.value))
        .catch((err) => logCaughtError(SHELL_EXT_ID, err, 'clipboard.writeText'))
      this.handleCopy(item.id)
    }
  }

  /**
   * Enter on text nothing matched: asks the first orchestrator where it goes.
   * Its answer opens a tool (`toolCalled` + `initialQuery`) or rewrites the
   * omnibar (`query`) so a provider shows the result for the user to confirm.
   * An answer that arrives after the user changed the text is dropped.
   */
  async tryOrchestratorRoute(): Promise<void> {
    const { savedQuery, routing } = this.store.getState()
    const { orchestrators } = this.tools
    if (routing || !savedQuery.trim() || orchestrators.length === 0) return
    this.store.setState({ routing: true })
    try {
      const res = await window.core.ipc.invoke(
        orchestrators[0].id,
        'route',
        { text: savedQuery },
        { callerExtId: SHELL_EXT_ID }
      )
      if (this.store.getState().savedQuery !== savedQuery || this.tools.activeTool) return
      const r = res as {
        success?: boolean
        data?: {
          ok?: boolean
          data?: { toolCalled?: string; initialQuery?: string; query?: string } | null
        }
      } | null
      const route = r?.success ? r.data : null
      if (!route?.ok || !route.data) return
      if (route.data.toolCalled) {
        this.openTool(route.data.toolCalled, route.data.initialQuery ?? '')
      } else if (route.data.query) {
        this.handleQueryChange(route.data.query)
      }
    } catch {
      /* the orchestrator logs its own failures; Enter just does nothing */
    } finally {
      this.store.setState({ routing: false })
    }
  }

  /**
   * True when the active tool registered an unmodified Backspace action that is
   * currently active (e.g. an edit form clearing a field) — then Backspace on an
   * empty omnibar belongs to the tool and must not return to the shell.
   */
  private _toolHandlesBackspace(): boolean {
    const actions = flattenShellActions(window.core?.shell?.getShellActionsGetter?.()?.() ?? [])
    return actions.some(
      (a) =>
        a.key === 'Backspace' &&
        !a.modifiers?.length &&
        (typeof a.activeOn !== 'function' || a.activeOn())
    )
  }

  handleOmniKeyDown(e: KeyboardEvent): void {
    const { savedQuery, selectedIndex } = this.store.getState()
    const { activeTool } = this.tools
    const navigableResults = this.providers.navigableResults

    // A held Backspace only deletes text: once the omnibar is empty its key
    // repeats are ignored, so leaving the tool (or touching a chip) takes a
    // fresh press after releasing the key.
    const emptyBackspace = e.key === 'Backspace' && this.store.getState().query === ''
    if (emptyBackspace && e.repeat) {
      e.preventDefault()
      return
    }

    if (activeTool && emptyBackspace && !this._toolHandlesBackspace()) {
      e.preventDefault()
      this.returnToShell()
      return
    }

    if (activeTool) return

    // Home has no Tab stops: letting the browser move focus shows a focus ring on
    // the next view before the focus policy pulls it back to the omnibar.
    if (e.key === 'Tab') {
      e.preventDefault()
      return
    }

    if (this.query.attachments.length > 0) {
      if (emptyBackspace) {
        e.preventDefault()
        if (this.query.attachmentSelected) this.removeLastAttachment()
        else this.query.setAttachmentSelected(true)
        return
      }
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
        this.query.setAttachmentSelected(false)
      }
    }

    if (emptyBackspace && this._activeCategory && this.query.attachments.length === 0) {
      e.preventDefault()
      this.exitCategory()
      return
    }

    if (navigableResults.length === 0) {
      if (e.key === 'Enter' && savedQuery.trim()) {
        void this.tryOrchestratorRoute()
      }
      return
    }

    // A wrapped query: the arrows move the caret between its rows first.
    if (selectedIndex < 0 && omniCaretOwnsArrow(this.refs.input, e)) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      this.refs.selectionSource = 'nav'
      this.setSelectedIndex((prev) => {
        const next = prev + 1
        return next < navigableResults.length ? next : prev
      })
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      this.refs.selectionSource = 'nav'
      this.setSelectedIndex((prev) => {
        const next = prev - 1
        return next >= -1 ? next : prev
      })
    } else if (e.key === 'ArrowLeft') {
      if (this._activeCategory && savedQuery.trim().length === 0) {
        e.preventDefault()
        this.exitCategory()
      }
    } else if (e.key === 'ArrowRight') {
      if (selectedIndex >= 0 && navigableResults[selectedIndex]) {
        e.preventDefault()
        const item = navigableResults[selectedIndex]
        if (item.kind === 'category' && item.category) {
          this.enterCategory(item.category)
          return
        }
        this._leaveCategoryForSearch()
        const title = item.title
        this.store.setState({ savedQuery: title, query: title, selectedIndex: -1 })
        this._syncProviders()
        this._recompute()
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const index = selectedIndex >= 0 && navigableResults[selectedIndex] ? selectedIndex : 0
      const item = navigableResults[index]
      if (e.shiftKey && this.openItemTool(item)) {
        return
      }
      void this.handleItemClick(item)
    }
  }

  handleDragMouseDown(e: MouseEvent): void {
    this.refs.hasDragged = true
    this.win.handleDragMouseDown(e, this.refs.container)
  }

  handleResizeMouseDown(e: MouseEvent, direction: string): void {
    this.refs.hasDragged = true
    this.win.handleResizeMouseDown(e, direction, this.refs.container)
  }

  closeCommandPalette(): void {
    this.commandPalette.close()
    this.ensureShellFocus()
  }

  toggleCommandPalette(): void {
    if (this.commandPalette.showCommandPalette) {
      this.closeCommandPalette()
      return
    }
    // Re-read the tool's actions so the palette reflects its current state, even if
    // the tool changed state without calling refreshShellActions.
    window.core?.shell?.refreshShellActions?.()
    this.commandPalette.open()
  }

  /**
   * Leave the active tool: back to the tool that opened it (with its query), or
   * else deactivate it and reset the omnibar to return to the main shell screen.
   */
  returnToShell(options?: { selectedIndex?: number }): void {
    const parent = this.tools.parentTool
    if (parent) {
      this.openTool(parent.id, parent.query, 'back')
      return
    }
    const exitingTool = this.tools.activeTool
    const playExit = this.refs.playToolExit
    if (exitingTool && playExit) {
      if (this._toolExitPending) return
      this._toolExitPending = true
      void playExit()
        .catch(() => {})
        .then(() => {
          this._toolExitPending = false
          // Another tool opened (or the shell reset) during the fade: leave it be.
          if (this.tools.activeTool !== exitingTool) return
          this._closeToolToShell(options)
        })
      return
    }
    this._closeToolToShell(options)
  }

  private _closeToolToShell(options?: { selectedIndex?: number }): void {
    // Its own height spring covers the switch to the main screen's cap.
    this._returningToShell = true
    const container = this.refs.container
    const fromH = container?.offsetHeight ?? 0
    const fromW = container?.offsetWidth ?? 0
    const exitingToolId = this.tools.activeTool
    // Leaving an auto-width tool: pin the current width so it does not jump to
    // windowWidth before the width spring starts alongside the position spring.
    let animateWidth = this.win.toolSize?.width != null && fromW > 0
    if (animateWidth) this.win.holdWidth(fromW)
    this.win.setToolSize(null)
    /** Starts the width spring once; returns its target width (undefined if none). */
    const startWidthSpring = (): number | undefined => {
      if (!animateWidth) return undefined
      animateWidth = false // once — finishReturn runs again after the height spring
      // Go straight to the main screen's auto width (measured now that it has
      // rendered), not to windowWidth and then a second spring back to the fit.
      const homeW = this._homeAutoWidth()
      const toW = homeW ?? this.store.getState().settings.windowWidth ?? 800
      if (homeW !== null) this.win.setToolSize({ width: homeW, height: null })
      this.win.animateToWidth(toW, fromW)
      return toW
    }

    this.tools.setActiveTool(null)
    this.query.reset()
    this.store.setState({
      showOmniBar: true,
    })
    this._syncProviders()
    this._recompute()

    // Root home only lists pinned/recent/category rows — drill into the tool's
    // category when it is not already visible so return focus can land on it.
    let selectedIndex = this._resolveReturnSelectedIndex(exitingToolId, options?.selectedIndex)
    if (
      selectedIndex < 0 &&
      exitingToolId &&
      options?.selectedIndex === undefined &&
      !this._activeCategory
    ) {
      const tool = this.tools.tools.find((t) => t.id === exitingToolId)
      if (tool) {
        this._activeCategory = toolCategory(tool)
        this._recompute()
        selectedIndex = this._resolveReturnSelectedIndex(exitingToolId)
        if (selectedIndex < 0) {
          // Hidden from home: the category would not list it either — stay on the root.
          this._activeCategory = null
          this._recompute()
        }
      }
    }
    this.refs.selectionSource = 'nav'
    this.navigation.setSelectedIndex(selectedIndex)

    const scrollHold = this._restoreHomeScroll(selectedIndex)

    const finishReturn = (): void => {
      this._returningToShell = false
      scrollHold?.finish()
      const toW = startWidthSpring()
      requestAnimationFrame(() => {
        this._sync.updatePosition(true, undefined, toW)
        this.ensureShellFocus()
      })
    }

    if (container && fromH > 0 && !this.refs.hasDragged) {
      requestAnimationFrame(() => {
        const toH = container.offsetHeight
        if (toH <= 0) {
          finishReturn()
          return
        }
        this.win.recordRestingHeight(toH)
        const toW = startWidthSpring()
        this._sync.updatePosition(true, toH, toW)
        if (Math.abs(fromH - toH) >= 1) {
          this.win.animateToHeight(null, fromH, finishReturn)
        } else {
          finishReturn()
        }
      })
    } else {
      finishReturn()
    }
  }

  private _applyPendingRecentToolIds(): void {
    if (!this._pendingRecentToolIds) return
    this.tools.setRecentToolIds(this._pendingRecentToolIds)
    this._pendingRecentToolIds = null
    this._recompute()
  }

  /** Pins the panel to the scroll saved by `openTool` until the return spring settles. */
  private _restoreHomeScroll(selectedIndex: number): ScrollHold | null {
    this._homeScrollHold?.cancel()
    const anchor = this._homeScrollAnchor
    this._homeScrollAnchor = null
    if (!anchor) return null
    const zoom = getZoom()
    const hold = holdScroll(
      () => this.refs.resultsPanel ?? null,
      (el) => resolveAnchorTop(el, anchor, zoom),
      {
        shouldStop: () =>
          this.tools.activeTool !== null ||
          this.query.savedQuery !== '' ||
          this.navigation.selectedIndex !== selectedIndex,
      }
    )
    this._homeScrollHold = hold
    return hold
  }

  private _resolveReturnSelectedIndex(
    exitingToolId: string | null,
    explicitIndex?: number
  ): number {
    if (explicitIndex !== undefined) return explicitIndex
    if (!exitingToolId) return -1
    return this.providers.navigableResults.findIndex((r) => r.id === exitingToolId)
  }

  private _toolWindowSizeSpec(toolId: string | null): ToolWindowSize | null {
    if (!toolId) return null
    const tool = this.tools.tools.find((t) => t.id === toolId)
    return tool?.manifest.behavior?.windowSize ?? null
  }

  /** Natural content size of the shell for the active tool. Separate for testability. */
  measureToolNaturalSize(): NaturalSize | null {
    const container = this.refs.container
    const spec = this.tools.activeToolWindowSize
    if (!container || !spec) return null
    const toolEl = (this.refs.toolHost?.firstElementChild as HTMLElement | null) ?? null
    return measureNaturalSize(container, spec, this.store.getState().settings, toolEl)
  }

  /**
   * Fits the shell to an auto-sized tool's content: width via the CSS width transition,
   * height and position via springs, staying anchored to `windowPosition` (centered by default).
   * Called whenever the tool's DOM changes; no-op when the size is unchanged.
   */
  syncToolAutoSize(): void {
    const container = this.refs.container
    const spec = this.tools.activeToolWindowSize
    if (!container || !spec || this.refs.hasDragged) return
    // The tool frontend loads asynchronously; measuring before it mounts would size the
    // shell to the empty host and then grow again (a visible bounce).
    if (!this.refs.toolHost?.firstElementChild) return
    const natural = this.measureToolNaturalSize()
    if (!natural) {
      // A width transition is running; measure again once it has settled.
      if (!this._autoSizeRetryPending) {
        this._autoSizeRetryPending = true
        setTimeout(() => {
          this._autoSizeRetryPending = false
          this.syncToolAutoSize()
        }, AUTO_SIZE_RETRY_MS)
      }
      return
    }
    const target = resolveToolWindowSize(spec, natural, this.store.getState().settings)
    if (!target) return
    const current = this.win.toolSize
    const same =
      current !== null &&
      Math.abs((current.width ?? 0) - (target.width ?? 0)) < 1 &&
      Math.abs((current.height ?? 0) - (target.height ?? 0)) < 1
    if (same) return

    const fromH = container.offsetHeight
    const fromW = container.offsetWidth
    this.win.setToolSize(target)
    const settings = this.store.getState().settings
    const toH = target.height ?? settings.windowMaxHeight ?? 600
    const toW = target.width ?? settings.windowWidth ?? 800
    // Width, height and position springs start in the same frame with the same
    // parameters, so the window stays anchored while it resizes.
    this.win.animateToWidth(toW, fromW)
    this.win.animateToHeight(toH, fromH)
    this._sync.updatePosition(true, toH, toW)
  }

  /**
   * Main screen auto width (MIN_AUTO_WIDTH…windowWidth) for its current content,
   * or null when it does not apply (window dragged) or cannot be measured yet.
   */
  private _homeAutoWidth(): number | null {
    if (!this._homeSettings.homeAutoWidth || this.refs.hasDragged) return null
    const natural = this.measureHomeNaturalSize()
    if (!natural) return null
    const target = resolveToolWindowSize(HOME_WINDOW_SIZE, natural, this.store.getState().settings)
    return target?.width ?? null
  }

  /** Natural width of the main screen (no tool open). Separate for testability. */
  measureHomeNaturalSize(): NaturalSize | null {
    const container = this.refs.container
    if (!container) return null
    return measureNaturalSize(container, HOME_WINDOW_SIZE, this.store.getState().settings)
  }

  /**
   * Main screen auto width ("Fit main screen width" setting, on by default): fits the shell's width to its content —
   * between MIN_AUTO_WIDTH and windowWidth — with the same width/position springs
   * as auto-sized tools. Height keeps the default behavior. Skipped while a tool
   * is open or after the user dragged/resized the window.
   */
  syncHomeAutoSize(): void {
    const container = this.refs.container
    if (!container || this.tools.activeTool || this.refs.hasDragged) return
    if (!this._homeSettings.homeAutoWidth) return
    const natural = this.measureHomeNaturalSize()
    if (!natural) {
      // A width transition is running; measure again once it has settled.
      if (!this._autoSizeRetryPending) {
        this._autoSizeRetryPending = true
        setTimeout(() => {
          this._autoSizeRetryPending = false
          this.syncHomeAutoSize()
        }, AUTO_SIZE_RETRY_MS)
      }
      return
    }
    const target = resolveToolWindowSize(HOME_WINDOW_SIZE, natural, this.store.getState().settings)
    if (!target?.width) return
    const current = this.win.toolSize
    if (current && current.height === null && Math.abs((current.width ?? 0) - target.width) < 1) {
      return
    }
    const fromW = container.offsetWidth
    this.win.setToolSize({ width: target.width, height: null })
    this.win.animateToWidth(target.width, fromW)
    // Width only: the height at this moment may be transient (a pasted image empties the
    // list until its providers answer), so the vertical place stays.
    this._sync.updatePosition(true, undefined, target.width, { keepY: true })
  }

  /**
   * Main screen taller height cap: selection in the list, or a non-empty query
   * (search mode). Typing already expands so ↓ into results does not flip 320→480
   * and recenter the panel.
   */
  private _isHomeExpanded(): boolean {
    if (this.tools.activeTool) return false
    const { selectedIndex, savedQuery } = this.store.getState()
    return selectedIndex >= 0 || savedQuery.trim() !== ''
  }

  /**
   * Main screen height with the given cap, measured with a running height spring ignored
   * (inline styles are swapped, read, and restored synchronously — nothing is painted).
   */
  measureHomeHeight(expanded: boolean): number {
    const container = this.refs.container
    if (!container) return 0
    const cap = this.win.homeMaxHeight(this.store.getState().settings, expanded)
    const style = container.style
    const saved = style.cssText
    style.transition = 'none'
    style.height = 'auto'
    style.setProperty('--shell-home-max-height', `${cap}px`)
    const h = container.offsetHeight
    style.cssText = saved
    return h
  }

  /**
   * The main screen grows when the selection enters the list (empty home) or a query
   * is typed, and shrinks when both are cleared. Height and position springs start in
   * the same frame (same parameters), so it stays centered: it grows up and down. Only
   * for this switch — returnToShell and the open path do their own sizing.
   */
  private _bindHomeHeightAnimation(): void {
    let prev: boolean | null = this.tools.activeTool ? null : this._isHomeExpanded()
    let pending = false
    let fromH = 0
    this.store.subscribe(() => {
      const cur = this.tools.activeTool ? null : this._isHomeExpanded()
      const changed = prev !== null && cur !== null && prev !== cur
      prev = cur
      const follow = this._homeFollow
      if (
        follow &&
        (cur === null || this._resettingForShow || this.store.getState().query !== follow.query)
      ) {
        this._homeFollow = null
      }
      if (!changed || this._returningToShell || this._resettingForShow) return
      // The user moved into/out of the list: opening is over, motion is wanted now — even
      // inside the no-motion window (fast keyboard use lands the first ↓ there).
      this._endOpenWithoutMotion()
      const container = this.refs.container
      if (!container || this.refs.hasDragged || this.win.size.height) return
      if (!pending) {
        // Painted height now (a running spring's value), before the new cap renders.
        fromH = this.win.springHeight ?? container.offsetHeight
        pending = true
      }
      requestAnimationFrame(() => {
        if (!pending) return
        pending = false
        if (this.tools.activeTool) return
        const toH = this.measureHomeHeight(this._isHomeExpanded())
        if (toH <= 0 || Math.abs(toH - fromH) < 1) return
        this.win.animateToHeight(toH, fromH)
        this._sync.updatePosition(true, toH)
        this._homeFollow = { query: this.store.getState().query, height: toH }
      })
    })
  }

  /**
   * After a compact/expanded switch, the results for the same query may still be on their
   * way (async providers): the switch measured a height that is about to change. Until the
   * query changes, follow the content's settled height with the same height + position
   * springs, so the window ends up centered on what it actually shows. Driven by a
   * ResizeObserver on the container (see `onContainerReady`); separate for testability.
   */
  syncHomeFollowHeight(): void {
    const follow = this._homeFollow
    if (!follow || this.tools.activeTool || this.refs.hasDragged || this.win.size.height) return
    // A running spring pins the height; the observer fires again once it hands back to CSS.
    if (this.win.isAnimatingHeight) return
    if (this.store.getState().query !== follow.query) {
      this._homeFollow = null
      return
    }
    const toH = this.measureHomeHeight(this._isHomeExpanded())
    if (toH <= 0 || Math.abs(toH - follow.height) < 1) return
    const fromH = follow.height
    follow.height = toH
    this.win.animateToHeight(toH, fromH)
    this._sync.updatePosition(true, toH)
  }

  private _observeHomeContentHeight(): void {
    const container = this.refs.container
    if (!container || this._homeResizeObserver || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => this.syncHomeFollowHeight())
    observer.observe(container)
    this._homeResizeObserver = observer
    this.cleanups.push(() => {
      observer.disconnect()
      this._homeResizeObserver = null
    })
  }

  containerStyle(): Record<string, string | undefined> {
    const { settings, isInitialLoad } = this.store.getState()
    return this.win.containerStyle(
      settings,
      this.tools.activeTool,
      isInitialLoad,
      this._isHomeExpanded()
    )
  }

  onContainerReady(): void {
    const settings = this.store.getState().settings
    this.refs.cfg = { ...(this.refs.cfg ?? {}), ...settings }
    this._observeHomeContentHeight()
    requestAnimationFrame(() => this._sync.updatePosition(true))
  }

  private _applySettings(s: ShellConfig): void {
    const prev = this.store.getState().settings
    const widthChanged = s.windowWidth !== prev.windowWidth
    const maxHeightChanged = s.windowMaxHeight !== prev.windowMaxHeight
    this.store.setState({ settings: s })
    this.refs.cfg = { ...(this.refs.cfg ?? {}), ...s }
    this.settings.applySettings(s)
    if (widthChanged || maxHeightChanged) {
      this.win.setSize({
        width: widthChanged ? null : this.win.size.width,
        height: maxHeightChanged ? null : this.win.size.height,
      })
    }
    requestAnimationFrame(() => {
      this._sync.updatePosition(true)
      if (widthChanged || maxHeightChanged) this.syncToolAutoSize()
    })
  }

  private _recordToolUsed(toolId: string, query = ''): void {
    window.core?.ipc
      ?.invoke(SHELL_EXT_ID, 'recordToolUsed', { toolId, query })
      .then((res: unknown) => {
        const r = res as { success: boolean; data: string[] } | null
        if (r?.success && Array.isArray(r.data)) {
          // Applying now would move the tool into Recent while it is open, so Esc
          // would land on a reshuffled main screen (selection and scroll jump to
          // the top). The new order shows from the next window open instead.
          this._pendingRecentToolIds = r.data
        }
        return window.core?.ipc?.invoke(SHELL_EXT_ID, 'getUsageStats', {})
      })
      .then((statsRes: unknown) => {
        const r = statsRes as { success: boolean; data: UsageStats } | null
        if (r?.success && r.data) {
          this.tools.setUsageStats(r.data)
          this._recompute()
        }
      })
      .catch((err) => logCaughtError(SHELL_EXT_ID, err, 'getUsageStats'))
  }

  private _recompute(): void {
    const { savedQuery } = this.store.getState()
    this.providers.recompute(
      this.tools.tools,
      savedQuery,
      this.tools.recentToolIds,
      this.tools.usageStats
    )
  }

  private _syncProviders(): void {
    const { savedQuery } = this.store.getState()
    this.providers.sync(
      savedQuery,
      this.tools.activeTool,
      this.tools.tools,
      this.tools.recentToolIds,
      this.tools.usageStats
    )
    this._refreshGlance()
  }

  private _syncActionProviders(): void {
    const { savedQuery } = this.store.getState()
    this.providers.syncActions(
      savedQuery,
      this.tools.activeTool,
      this.tools.tools,
      this.tools.recentToolIds,
      this.tools.usageStats
    )
  }

  private _syncListProviders(): void {
    const { savedQuery } = this.store.getState()
    this.providers.sync(
      savedQuery,
      this.tools.activeTool,
      this.tools.tools,
      this.tools.recentToolIds,
      this.tools.usageStats,
      { skipActionProviders: true }
    )
  }

  private _bindQuerySelectionSync(): void {
    let prevSelected = this.store.getState().selectedIndex
    let prevSaved = this.store.getState().savedQuery
    let prevListLen = this.providers.navigableResults.length
    let prevActiveTool = this.tools.activeTool

    this.store.subscribe(() => {
      const { selectedIndex, savedQuery } = this.store.getState()
      const navigableResults = this.providers.navigableResults
      const activeTool = this.tools.activeTool

      if (activeTool) {
        prevActiveTool = activeTool
        prevSelected = selectedIndex
        prevSaved = savedQuery
        prevListLen = navigableResults.length
        return
      }
      if (activeTool !== prevActiveTool) {
        prevActiveTool = activeTool
        return
      }
      if (
        selectedIndex === prevSelected &&
        savedQuery === prevSaved &&
        navigableResults.length === prevListLen
      ) {
        return
      }
      prevSelected = selectedIndex
      prevSaved = savedQuery
      prevListLen = navigableResults.length

      if (selectedIndex === -1 || this.refs.selectionSource === 'type') {
        if (this.query.query !== savedQuery) this.query.setQuery(savedQuery)
      } else if (navigableResults[selectedIndex]) {
        const item = navigableResults[selectedIndex]
        if (this.query.query !== item.title) this.query.setQuery(item.title)
      }
    })
  }

  /** Handle omnibar show/hide/clear actions from the shell bridge. */
  private _bindOmniBarControl(): void {
    const shell = window.core?.shell
    if (!shell) return

    const offOmni = shell.subscribeOmniBarControl((action) => {
      if (action === 'hide') {
        this.store.setState({ showOmniBar: false })
        this.refs.input?.blur()
      } else if (action === 'show') {
        this.store.setState({ showOmniBar: true })
        // Defer until Lit re-enables the input (sync ensureShellFocus sees disabled=true).
        requestAnimationFrame(() => {
          requestAnimationFrame(() => this.ensureShellFocus())
        })
      } else if (typeof action === 'object' && action?.type === 'set') {
        this.query.handleChange(action.value)
        this._recompute()
        requestAnimationFrame(() => this.ensureShellFocus())
      } else if (action === 'clear') {
        this.query.reset()
        this.navigation.reset()
        this.providers.clearProviderStates()
        this._syncProviders()
        this._recompute()
      }
    })
    this.cleanups.push(offOmni)
  }

  /** Serve `core.shell.openTool` from the shell bridge. */
  private _bindOpenTool(): void {
    const off = window.core?.shell?.bindOpenTool?.((toolId, query) =>
      this.openToolFromApi(toolId, query)
    )
    if (off) this.cleanups.push(off)
    const offEvent = window.core?.events?.on('open-tool', (detail) => {
      if (!detail?.toolId) return
      this.openToolFromApi(detail.toolId, detail.query ?? '')
    })
    if (offEvent) this.cleanups.push(offEvent)
  }

  /** Clamp window position to viewport bounds whenever store updates. */
  private _bindPositionClamp(): void {
    this.store.subscribe(() => {
      const el = this.refs.container
      if (!el) return
      const zoom = getZoom()
      const dw = window.innerWidth / zoom
      const dh = window.innerHeight / zoom
      const settings = this.store.getState().settings
      const effective = this.win.effectiveSize
      const winWidth = resolveLayoutWidth(el, settings, effective.width)
      const winHeight = resolveLayoutHeight(el, settings, {
        manualHeight: effective.height,
        springHeight: this.win.springHeight,
        activeTool: this.tools.activeTool !== null,
      })
      const maxX = Math.max(0, dw - winWidth)
      const maxY = Math.max(0, dh - winHeight)
      const { x, y } = this.win.position
      const clampedX = Math.max(0, Math.min(x, maxX))
      const clampedY = Math.max(0, Math.min(y, maxY))
      if (clampedX !== x || clampedY !== y) {
        this.win.setPosition({ x: clampedX, y: clampedY })
      }
    })
  }
}
