import type { ProviderEvalPayload, ReactiveController, ReactiveControllerHost } from '@nuxyorg/core'
import { withoutListedUnder } from '../utils/listed-under.ts'
import { logCaughtError } from '@nuxyorg/core'
import type { Provider, Tool, ProviderState, ListItem, UsageStats } from '../types.ts'
import {
  buildOmnibarSections,
  buildNavigableResults,
  buildProviderCardItems,
  type AttachmentOptions,
  type OmnibarSection,
} from '../utils/list-results.ts'
import type { HomeOptions } from '../utils/home-sections.ts'
import { acceptsAttachments } from '../utils/attachments.ts'

interface SyncOptions {
  /** When true, only non-action providers are evaluated (debounced list/search providers). */
  skipActionProviders?: boolean
}

export class ProviderController implements ReactiveController {
  private _providers: Provider[] = []
  /** Every provider; `_providers` leaves out those listed under an installed hub. */
  private _allProviders: Provider[] = []
  private _installedToolIds: string[] = []
  private _providerStates: Record<string, ProviderState> = {}
  private _omnibarSections: OmnibarSection[] = []
  private _listResults: ListItem[] = []
  private _providerCardItems: ListItem[] = []
  private _navigableResults: ListItem[] = []
  private _isAnyListProviderLoading = false
  private _queryGeneration = 0
  private _actionQueryGeneration = 0
  private _debounceTimer: ReturnType<typeof setTimeout> | null = null
  private _loadingTimers: ReturnType<typeof setTimeout>[] = []
  private _actionLoadingTimers: ReturnType<typeof setTimeout>[] = []
  private _homeOptions: (() => HomeOptions | undefined) | null = null
  private _attachmentOptions: (() => AttachmentOptions) | null = null

  get providers(): Provider[] {
    return this._providers
  }
  get providerStates(): Record<string, ProviderState> {
    return this._providerStates
  }
  get omnibarSections(): OmnibarSection[] {
    return this._omnibarSections
  }
  get listResults(): ListItem[] {
    return this._listResults
  }
  get providerCardItems(): ListItem[] {
    return this._providerCardItems
  }
  get navigableResults(): ListItem[] {
    return this._navigableResults
  }
  get isAnyListProviderLoading(): boolean {
    return this._isAnyListProviderLoading
  }

  constructor(private readonly host: ReactiveControllerHost) {
    host.addController(this)
  }

  hostConnected(): void {}

  /**
   * Supplies the home-page state (pinned/hidden tools). When set, an
   * empty query renders the grouped home sections instead of the flat tool list.
   */
  setHomeOptionsGetter(getter: (() => HomeOptions | undefined) | null): void {
    this._homeOptions = getter
  }

  /**
   * Supplies the omnibar attachments. While any is present only providers whose
   * manifest `providerAccepts` covers it are evaluated (with `{ text, attachments }`,
   * even for empty text) and the tool list is hidden.
   */
  setAttachmentsGetter(getter: (() => AttachmentOptions) | null): void {
    this._attachmentOptions = getter
  }

  private _attachments() {
    return this._attachmentOptions?.()?.attachments ?? []
  }

  /** Providers that may be evaluated for the current attachments (all when there are none). */
  private _eligible(provider: Provider): boolean {
    const attachments = this._attachments()
    return attachments.length === 0 || acceptsAttachments(provider, attachments)
  }

  setProviders(providers: Provider[]): void {
    this._allProviders = providers
    this._applyListedUnder()
    this.host.requestUpdate()
  }

  /** The installed tools, to know which hubs are present (manifest `listedUnder`). */
  setInstalledTools(tools: Tool[]): void {
    this._installedToolIds = tools.map((t) => t.id)
    this._applyListedUnder()
    this.host.requestUpdate()
  }

  private _installedIds(): Set<string> {
    return new Set([...this._installedToolIds, ...this._allProviders.map((p) => p.id)])
  }

  /** Providers listed under an installed hub are not evaluated nor shown. */
  private _applyListedUnder(): void {
    this._providers = withoutListedUnder(this._allProviders, this._installedIds())
  }

  /** Removes states of providers that are not eligible for the current attachments. */
  private _dropIneligibleStates(): void {
    const next: Record<string, ProviderState> = {}
    for (const [id, state] of Object.entries(this._providerStates)) {
      const provider = this._providers.find((p) => p.id === id)
      if (provider && this._eligible(provider)) next[id] = state
    }
    this._providerStates = next
    this.host.requestUpdate()
  }

  clearProviderStates(): void {
    this._providerStates = {}
    this._isAnyListProviderLoading = false
    this.host.requestUpdate()
  }

  recompute(
    tools: Tool[],
    savedQuery: string,
    recentToolIds: string[],
    usageStats: UsageStats = {}
  ): void {
    const { sections, flatItems } = buildOmnibarSections(
      withoutListedUnder(tools, new Set([...tools.map((t) => t.id), ...this._installedIds()])),
      savedQuery,
      this._providerStates,
      recentToolIds,
      this._providers,
      usageStats,
      this._homeOptions?.(),
      this._attachmentOptions?.() ?? undefined
    )
    this._omnibarSections = sections
    this._listResults = flatItems
    this._providerCardItems = buildProviderCardItems(this._providerStates, this._providers)
    this._navigableResults = buildNavigableResults(flatItems, this._providerStates, this._providers)
    this._isAnyListProviderLoading = Object.values(this._providerStates).some(
      (s) => s.type === 'list' && s.loading
    )
    this.host.requestUpdate()
  }

  private _isActionProvider(provider: Provider): boolean {
    return Boolean(provider.manifest?.providerGroup)
  }

  private _clearActionProviderStates(
    tools: Tool[],
    query: string,
    recentToolIds: string[],
    usageStats: UsageStats = {}
  ): void {
    const actionProviders = this._providers.filter((p) => this._isActionProvider(p))
    if (actionProviders.length === 0) return

    const hasActionState = actionProviders.some((p) => this._providerStates[p.id])
    if (!hasActionState) return

    this._actionQueryGeneration++
    this._actionLoadingTimers.forEach(clearTimeout)
    this._actionLoadingTimers = []

    const nextStates = { ...this._providerStates }
    for (const provider of actionProviders) {
      delete nextStates[provider.id]
    }
    this._providerStates = nextStates
    this.recompute(tools, query, recentToolIds, usageStats)
  }

  /** Immediate eval for action providers (e.g. Save as note). */
  syncActions(
    query: string,
    activeTool: string | null,
    tools: Tool[],
    recentToolIds: string[],
    usageStats: UsageStats = {}
  ): void {
    const hasAttachments = this._attachments().length > 0
    if (activeTool || (query.trim().length === 0 && !hasAttachments)) {
      this._clearActionProviderStates(tools, query, recentToolIds, usageStats)
      return
    }

    const actionProviders = this._providers.filter(
      (p) => this._isActionProvider(p) && this._eligible(p)
    )
    if (actionProviders.length === 0) return

    this._actionLoadingTimers.forEach(clearTimeout)
    this._actionLoadingTimers = []

    const generation = ++this._actionQueryGeneration
    const nextStates = { ...this._providerStates }
    for (const provider of actionProviders) {
      const type = (provider.manifest?.providerType as ProviderState['type']) || 'list'
      const name = provider.manifest?.name || provider.id
      const existing = this._providerStates[provider.id]
      nextStates[provider.id] = {
        // See sync(): no immediate loading state without stale items to keep.
        loading: Boolean(existing?.items?.length),
        items: existing?.items ?? [],
        type,
        name,
      }
    }
    this._providerStates = nextStates
    this.recompute(tools, query, recentToolIds, usageStats)

    for (const provider of actionProviders) {
      this._invokeProviderEval(
        provider,
        query,
        generation,
        tools,
        recentToolIds,
        usageStats,
        this._actionLoadingTimers,
        () => this._actionQueryGeneration
      )
    }
  }

  sync(
    query: string,
    activeTool: string | null,
    tools: Tool[],
    recentToolIds: string[],
    usageStats: UsageStats = {},
    options: SyncOptions = {}
  ): void {
    if (this._debounceTimer) clearTimeout(this._debounceTimer)
    if (!options.skipActionProviders) {
      this._loadingTimers.forEach(clearTimeout)
      this._loadingTimers = []
    }

    const hasAttachments = this._attachments().length > 0
    if (activeTool || (query.trim().length === 0 && !hasAttachments)) {
      this.clearProviderStates()
      this.recompute(tools, query, recentToolIds, usageStats)
      return
    }

    const targets = (
      options.skipActionProviders
        ? this._providers.filter((p) => !this._isActionProvider(p))
        : this._providers
    ).filter((p) => this._eligible(p))
    if (targets.length === 0) {
      if (hasAttachments) {
        // Nothing (else) accepts the attachment: drop results of the text-only query —
        // but keep accepting action providers' results when only list providers were synced.
        if (options.skipActionProviders) this._dropIneligibleStates()
        else this.clearProviderStates()
        this.recompute(tools, query, recentToolIds, usageStats)
      }
      return
    }

    const generation = ++this._queryGeneration
    this._debounceTimer = setTimeout(() => {
      const nextStates: Record<string, ProviderState> = {}
      if (options.skipActionProviders) {
        for (const [id, state] of Object.entries(this._providerStates)) {
          const p = this._providers.find((x) => x.id === id)
          if (!p || this._eligible(p)) nextStates[id] = state
        }
      }
      for (const provider of targets) {
        const type = (provider.manifest?.providerType as ProviderState['type']) || 'list'
        const name = provider.manifest?.name || provider.id
        const existing = this._providerStates[provider.id]
        nextStates[provider.id] = {
          // Only mark loading now when stale items stay on screen; an empty provider
          // gets its skeleton from the 150 ms timer in _invokeProviderEval, so a fast
          // answer never flashes a loading section (the height bounce while typing).
          loading: Boolean(existing?.items?.length),
          items: existing?.items ?? [],
          type,
          name,
        }
      }
      this._providerStates = nextStates
      this._isAnyListProviderLoading = Object.values(nextStates).some(
        (s) => s.type === 'list' && s.loading
      )
      this.recompute(tools, query, recentToolIds, usageStats)

      for (const provider of targets) {
        this._invokeProviderEval(
          provider,
          query,
          generation,
          tools,
          recentToolIds,
          usageStats,
          this._loadingTimers,
          () => this._queryGeneration
        )
      }
    }, 50)
  }

  private _invokeProviderEval(
    provider: Provider,
    query: string,
    generation: number,
    tools: Tool[],
    recentToolIds: string[],
    usageStats: UsageStats,
    loadingTimers: ReturnType<typeof setTimeout>[],
    currentGeneration: () => number
  ): void {
    const type = (provider.manifest?.providerType as ProviderState['type']) || 'list'
    const name = provider.manifest?.name || provider.id

    // Delayed skeleton: only when the provider takes longer than 150 ms and has no stale items
    const loadingTimer = setTimeout(() => {
      if (generation !== currentGeneration()) return
      const existing = this._providerStates[provider.id]
      if (existing?.items?.length) return
      this._providerStates = {
        ...this._providerStates,
        [provider.id]: { loading: true, items: [], type, name },
      }
      this._isAnyListProviderLoading = Object.values(this._providerStates).some(
        (s) => s.type === 'list' && s.loading
      )
      this.recompute(tools, query, recentToolIds, usageStats)
    }, 150)
    loadingTimers.push(loadingTimer)

    const attachments = this._attachments()
    const payload: ProviderEvalPayload =
      attachments.length > 0 && acceptsAttachments(provider, attachments)
        ? { text: query, attachments }
        : { text: query }

    window.core?.ipc
      ?.invoke(provider.id, 'eval', payload)
      .then((res: unknown) => {
        clearTimeout(loadingTimer)
        if (generation !== currentGeneration()) return
        const r = res as { success: boolean; data?: { items?: ProviderState['items'] } } | null
        this._providerStates = {
          ...this._providerStates,
          [provider.id]: {
            loading: false,
            items: r?.success && r.data?.items ? r.data.items : [],
            type,
            name,
          },
        }
        this.recompute(tools, query, recentToolIds, usageStats)
      })
      .catch((err) => {
        clearTimeout(loadingTimer)
        if (generation !== currentGeneration()) return
        logCaughtError('com.nuxy.shell', err, `provider:${provider.id}`)
        this._providerStates = {
          ...this._providerStates,
          [provider.id]: { loading: false, items: [], type, name },
        }
        this.recompute(tools, query, recentToolIds, usageStats)
      })
  }
}
