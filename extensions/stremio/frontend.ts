import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  ref,
  state,
  type TemplateResult,
  type PropertyValues,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { StremioController } from './controller.ts'
import { isFavorited } from './utils/favorites.ts'
import type { MetaResult, EpisodeResult, StreamResult } from './types.ts'
import { resolveImageUrl } from '../ui-default/src/utils/resolve-image-url.ts'

const GRID_MIN_CELL_WIDTH = 150
const GRID_GAP = 12

function pad(season: number, episode: number): string {
  return `S${season}E${String(episode).padStart(2, '0')}`
}

function formatDate(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

@customElement('nuxy-tool-stremio')
export class NuxyToolStremioElement extends LitElement implements NuxyToolElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
    }
    nuxy-two-panel {
      flex: 1;
      min-height: 0;
    }
    .nuxy-stremio-panel {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      min-width: 0;
      box-sizing: border-box;
    }
    .nuxy-stremio-home {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .nuxy-stremio-home-header {
      padding: var(--space-2) var(--space-3) 0;
    }
    .nuxy-stremio-hint {
      padding: 0 var(--space-3) var(--space-2);
      flex-shrink: 0;
    }
    .nuxy-stremio-detail-panel {
      display: flex;
      flex-direction: column;
      flex: 1;
      padding: var(--space-5);
      overflow-y: auto;
      gap: var(--space-4);
    }
    .nuxy-stremio-detail-image {
      width: 100%;
      border-radius: var(--radius-md);
      overflow: hidden;
      background: var(--surface-overlay, rgba(255, 255, 255, 0.04));
      flex-shrink: 0;
    }
    .nuxy-stremio-detail-image--poster {
      aspect-ratio: 2 / 3;
    }
    .nuxy-stremio-detail-image--thumb {
      aspect-ratio: 16 / 9;
    }
    .nuxy-stremio-detail-image img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .nuxy-stremio-detail-image--placeholder {
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
    }
    .nuxy-stremio-title-text {
      line-height: 1.4;
      word-break: break-word;
    }
    .nuxy-stremio-overview {
      opacity: 0.7;
      line-height: 1.5;
    }
    .nuxy-stremio-link-text {
      opacity: 0.35;
      word-break: break-all;
      overflow: hidden;
      max-height: 3em;
    }
    .nuxy-stremio-skeleton-grid {
      flex: 1;
      min-height: 0;
    }
    .nuxy-stremio-skeleton-card {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      width: 100%;
      min-width: 0;
    }
    .nuxy-stremio-skeleton-poster {
      display: block;
      width: 100%;
      aspect-ratio: 2 / 3;
      border-radius: var(--radius-md);
    }
    .nuxy-stremio-skeleton-list {
      display: flex;
      flex-direction: column;
    }
    .nuxy-stremio-skeleton-list-item {
      display: flex;
      align-items: center;
      gap: var(--space-4);
      width: 100%;
      min-width: 0;
    }
    nuxy-list-item .nuxy-stremio-skeleton-list-item {
      padding: 0;
    }
    .nuxy-stremio-skeleton-list-item__thumb {
      flex-shrink: 0;
      border-radius: var(--radius-sm);
    }
    .nuxy-stremio-skeleton-list-item__body {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      flex: 1;
      min-width: 0;
    }
    .nuxy-stremio-skeleton-section {
      padding: var(--space-2) var(--space-5) var(--space-1);
    }
    .nuxy-stremio-skeleton-detail-poster {
      display: block;
      width: 100%;
      aspect-ratio: 2 / 3;
      border-radius: var(--radius-md);
    }
    .nuxy-stremio-skeleton-detail-thumb {
      display: block;
      width: 100%;
      aspect-ratio: 16 / 9;
      border-radius: var(--radius-md);
    }
    .nuxy-stremio-skeleton-props {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      padding: var(--space-3) 0;
    }
    .nuxy-stremio-skeleton-prop-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
    }
  `

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: StremioController | null = null
  private _query = ''
  private omniPortalHost: HTMLDivElement | null = null
  private episodeDetailThumbKey = ''
  private episodeDetailThumbPreloadGen = 0

  @state()
  declare private episodeDetailResolvedThumb: string

  @state()
  declare private episodeDetailThumbFailed: boolean

  @state()
  declare private episodeDetailThumbLoading: boolean

  private onOmniPortalRef = (el: Element | undefined): void => {
    this.omniPortalHost = (el as HTMLDivElement | null | undefined) ?? null
    this.controller?.setOmniPortalHost(this.omniPortalHost)
  }

  private onActiveIndexChange = (event: CustomEvent<{ index: number }>): void => {
    this.controller?.setSelectedIndex(event.detail.index)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.controller = new StremioController(() => this.requestUpdate())
    this.controller.setOmniPortalHost(this.omniPortalHost)
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
  }

  protected willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed)
    const c = this.controller
    if (!c || c.state.view !== 'episodes') return
    const ep = c.filteredEpisodes[c.state.selectedIndex]
    const key = ep?.id ?? ''
    if (key && key !== this.episodeDetailThumbKey) {
      this.episodeDetailThumbKey = key
      void this.preloadEpisodeDetailThumb(ep!)
    }
  }

  private async preloadEpisodeDetailThumb(ep: EpisodeResult): Promise<void> {
    const gen = ++this.episodeDetailThumbPreloadGen
    const primary = ep.thumbnail.trim()

    this.episodeDetailResolvedThumb = ''
    this.episodeDetailThumbFailed = false
    this.episodeDetailThumbLoading = !!primary

    if (!primary) {
      this.episodeDetailThumbLoading = false
      this.episodeDetailThumbFailed = true
      return
    }

    const resolved = await resolveImageUrl(primary, ep.thumbnailFallback)
    if (gen !== this.episodeDetailThumbPreloadGen) return

    this.episodeDetailThumbLoading = false
    if (resolved) {
      this.episodeDetailResolvedThumb = resolved
      return
    }

    this.episodeDetailThumbFailed = true
  }

  get query(): string {
    return this._query
  }
  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }

  private onBreadcrumbNavigate = (event: CustomEvent<{ index: number }>): void => {
    this.controller?.navigateBreadcrumb(event.detail.index)
  }

  private onChipBarSelect = (event: CustomEvent<{ id: string }>): void => {
    this.controller?.selectToolbarValue(event.detail.id)
  }

  private onChipBarActivate = (event: CustomEvent<{ id: string }>): void => {
    this.controller?.selectToolbarValue(event.detail.id)
  }

  render() {
    if (!this.controller) return nothing
    return html`
      <div class="nuxy-stremio-omni-portal" ${ref(this.onOmniPortalRef)}></div>
      <nuxy-two-panel min-scale="1/4" default-position="2/3">
        <div slot="left" class="nuxy-stremio-panel">${this.renderLeft()}</div>
        <div slot="right" class="nuxy-stremio-panel">${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderBreadcrumb(): TemplateResult | typeof nothing {
    const c = this.controller!
    const segments = c.breadcrumbSegments()
    if (segments.length === 0) return nothing
    const items = segments.map(({ label, depth }) => ({ label, index: depth }))
    return html`
      <nuxy-breadcrumb
        items=${JSON.stringify(items)}
        separator="›"
        focus-index=${c.state.breadcrumbFocusIndex}
        ?chrome-active=${c.state.chromeFocus === 'breadcrumb'}
        @nuxy-breadcrumb-navigate=${this.onBreadcrumbNavigate}
      ></nuxy-breadcrumb>
    `
  }

  private renderToolbar(): TemplateResult | typeof nothing {
    const c = this.controller!
    const items = c.toolbarItems()
    if (items.length === 0) return nothing
    return html`
      <nuxy-chip-bar
        items=${JSON.stringify(items)}
        mode=${c.toolbarMode()}
        value=${c.toolbarValue()}
        focus-index=${c.state.toolbarFocusIndex}
        ?chrome-active=${c.state.chromeFocus === 'toolbar'}
        @nuxy-chip-bar-select=${this.onChipBarSelect}
        @nuxy-chip-bar-activate=${this.onChipBarActivate}
      ></nuxy-chip-bar>
    `
  }

  private renderLeft(): TemplateResult {
    const c = this.controller!
    const { view, loading, error, actionError, favorites } = c.state
    const t = c.t.t
    const breadcrumb = this.renderBreadcrumb()

    if (loading) {
      return html`${breadcrumb}${this.renderLoadingSkeleton()}`
    }

    if (c.isHomeScreen()) {
      const recentItems = c.homeRecents()
      const homeItems = c.homeMetaList()
      if (homeItems.length === 0) {
        return html`<nuxy-empty-state
          message=${t('home.empty.message')}
          hint=${t('home.empty.hint')}
        ></nuxy-empty-state>`
      }
      const headerLabel =
        recentItems.length > 0 && favorites.length > 0
          ? t('home.recentsAndFavorites')
          : recentItems.length > 0
            ? t('home.recents')
            : t('home.favorites')
      return html`
        ${breadcrumb}
        <div class="nuxy-stremio-home">
          <div class="nuxy-stremio-home-header">
            <nuxy-section-header label=${headerLabel}></nuxy-section-header>
          </div>
          ${this.renderMetaGrid(homeItems, true)}
        </div>
      `
    }
    if (error) {
      return html`${breadcrumb}<nuxy-alert variant="error">${error}</nuxy-alert>`
    }
    if (actionError) {
      return html`${breadcrumb}<nuxy-alert variant="error">${actionError}</nuxy-alert>`
    }

    if (view === 'streams') {
      return html`${breadcrumb}${this.renderToolbar()}${this.renderTorrentClientHint()}${this.renderStreamList()}`
    }
    if (view === 'episodes') {
      return html`${breadcrumb}${this.renderToolbar()}${this.renderEpisodeList()}`
    }

    if (c.state.metas.length === 0) {
      if (c.isSearchPending()) {
        return html`${breadcrumb}<nuxy-empty-state
            message=${t('search.pending.message')}
            hint=${t('search.pending.hint')}
          ></nuxy-empty-state>`
      }
      return html`${breadcrumb}<nuxy-empty-state
          message=${t('search.noResults.message')}
          hint=${t('search.noResults.hint')}
        ></nuxy-empty-state>`
    }
    return html`${breadcrumb}${this.renderMetaGrid(c.state.metas)}`
  }

  private renderTorrentClientHint(): TemplateResult | typeof nothing {
    const c = this.controller!
    if (!c.showTorrentClientHint()) return nothing
    return html`
      <div class="nuxy-stremio-hint">
        <nuxy-alert variant="warning">${c.t.t('streams.torrentClientHint')}</nuxy-alert>
      </div>
    `
  }

  private loadingSkeletonKind(): 'grid' | 'episodes' | 'streams' {
    const { selectedMeta, episodes, view } = this.controller!.state
    if (!selectedMeta) return 'grid'
    if (selectedMeta.type === 'series' && episodes.length === 0 && view !== 'streams') {
      return 'episodes'
    }
    return 'streams'
  }

  private renderLoadingSkeleton(): TemplateResult {
    const kind = this.loadingSkeletonKind()
    if (kind === 'grid') return this.renderGridSkeleton()
    if (kind === 'episodes') return this.renderEpisodeListSkeleton()
    return this.renderStreamListSkeleton()
  }

  private renderGridSkeleton(): TemplateResult {
    return html`
      <nuxy-grid
        class="nuxy-stremio-skeleton-grid"
        min-cell-width=${GRID_MIN_CELL_WIDTH}
        gap=${GRID_GAP}
        .scrollLookahead=${false}
      >
        ${Array.from({ length: 8 }).map(
          () => html`
            <nuxy-grid-item>
              <div class="nuxy-stremio-skeleton-card">
                <nuxy-skeleton class="nuxy-stremio-skeleton-poster"></nuxy-skeleton>
                <nuxy-skeleton variant="text" width="85%"></nuxy-skeleton>
                <nuxy-skeleton variant="text" width="55%"></nuxy-skeleton>
              </div>
            </nuxy-grid-item>
          `
        )}
      </nuxy-grid>
    `
  }

  private renderEpisodeListSkeleton(): TemplateResult {
    const rows = [
      { section: true },
      { section: false },
      { section: false },
      { section: false },
      { section: true },
      { section: false },
      { section: false },
    ]
    return html`
      <nuxy-list class="nuxy-stremio-skeleton-list">
        ${rows.map((row) =>
          row.section
            ? html`
                <div class="nuxy-stremio-skeleton-section">
                  <nuxy-skeleton variant="text" width="30%"></nuxy-skeleton>
                </div>
              `
            : html`
                <nuxy-list-item>
                  <div class="nuxy-stremio-skeleton-list-item">
                    <nuxy-skeleton
                      class="nuxy-stremio-skeleton-list-item__thumb"
                      width="80"
                      height="45"
                    ></nuxy-skeleton>
                    <div class="nuxy-stremio-skeleton-list-item__body">
                      <nuxy-skeleton variant="text" width="70%"></nuxy-skeleton>
                      <nuxy-skeleton variant="text" width="35%"></nuxy-skeleton>
                    </div>
                  </div>
                </nuxy-list-item>
              `
        )}
      </nuxy-list>
    `
  }

  private renderStreamListSkeleton(): TemplateResult {
    return html`
      <nuxy-list class="nuxy-stremio-skeleton-list">
        ${Array.from({ length: 7 }).map(
          (_, idx) => html`
            <nuxy-list-item>
              <nuxy-list-item-body>
                <nuxy-skeleton
                  variant="text"
                  width=${idx % 2 === 0 ? '75%' : '62%'}
                ></nuxy-skeleton>
                <nuxy-skeleton variant="text" width="28%"></nuxy-skeleton>
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
    `
  }

  private renderDetailSkeleton(): TemplateResult {
    const kind = this.loadingSkeletonKind()
    if (kind === 'grid') return this.renderMetaDetailSkeleton()
    if (kind === 'episodes') return this.renderEpisodeDetailSkeleton()
    return this.renderStreamDetailSkeleton()
  }

  private renderMetaDetailSkeleton(): TemplateResult {
    return html`
      <div class="nuxy-stremio-detail-panel">
        <nuxy-skeleton class="nuxy-stremio-skeleton-detail-poster"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="72%"></nuxy-skeleton>
        ${this.renderDetailPropsSkeleton(4)}
      </div>
    `
  }

  private renderEpisodeDetailSkeleton(): TemplateResult {
    return html`
      <div class="nuxy-stremio-detail-panel">
        <nuxy-skeleton variant="text" width="55%"></nuxy-skeleton>
        <nuxy-skeleton class="nuxy-stremio-skeleton-detail-thumb"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="100%"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="88%"></nuxy-skeleton>
        ${this.renderDetailPropsSkeleton(3)}
      </div>
    `
  }

  private renderStreamDetailSkeleton(): TemplateResult {
    return html`
      <div class="nuxy-stremio-detail-panel">
        <nuxy-skeleton variant="text" width="68%"></nuxy-skeleton>
        ${this.renderDetailPropsSkeleton(2)}
        <nuxy-skeleton variant="text" width="100%"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="92%"></nuxy-skeleton>
      </div>
    `
  }

  private renderDetailPropsSkeleton(rows: number): TemplateResult {
    return html`
      <div class="nuxy-stremio-skeleton-props">
        ${Array.from({ length: rows }).map(
          () => html`
            <div class="nuxy-stremio-skeleton-prop-row">
              <nuxy-skeleton variant="text" width="28%"></nuxy-skeleton>
              <nuxy-skeleton variant="text" width="42%"></nuxy-skeleton>
            </div>
          `
        )}
      </div>
    `
  }

  private metaFooter(item: MetaResult): string {
    const c = this.controller!
    const t = c.t.t
    const kind = item.type === 'series' ? t('badge.series') : t('badge.movie')
    return item.year ? `${kind} · ${item.year}` : kind
  }

  private renderMetaGrid(items: MetaResult[], showFavoriteBadge = true): TemplateResult {
    const c = this.controller!
    const { selectedIndex, favorites } = c.state
    return html`
      <nuxy-grid
        min-cell-width=${GRID_MIN_CELL_WIDTH}
        gap=${GRID_GAP}
        keyboard-nav
        omnibar-handoff
        .scrollLookahead=${false}
        .activeIndex=${selectedIndex}
        @active-index-change=${this.onActiveIndexChange}
      >
        ${items.map((item, idx) => {
          const fav = showFavoriteBadge && isFavorited(favorites, item.id)
          return html`
            <nuxy-grid-item
              .active=${idx === selectedIndex}
              title=${item.name}
              @click=${() => c.setSelectedIndex(idx)}
              @dblclick=${() => c.openMeta(item)}
            >
              <nuxy-poster-card
                poster=${item.poster}
                title=${item.name}
                subtitle=${this.metaFooter(item)}
                ?favorite=${fav}
                ?active=${idx === selectedIndex}
              ></nuxy-poster-card>
            </nuxy-grid-item>
          `
        })}
      </nuxy-grid>
    `
  }

  private renderEpisodeList(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { selectedIndex } = c.state
    const episodes = c.filteredEpisodes
    if (episodes.length === 0) {
      if (c.episodesOffersNewSearch()) {
        return html`<nuxy-empty-state
          message=${t('episodes.newSearch.message', { query: c.state.query.trim() })}
          hint=${t('episodes.newSearch.hint')}
        ></nuxy-empty-state>`
      }
      return html`<nuxy-empty-state message=${t('episodes.empty')}></nuxy-empty-state>`
    }
    // Episodes arrive sorted by season; emit a section header on each season change.
    // Headers are not nuxy-list-item, so they don't shift the active-index/selectedIndex.
    let lastSeason: number | null = null
    return html`
      <nuxy-list active-index=${selectedIndex}>
        ${episodes.map((item: EpisodeResult, idx: number) => {
          const seasonHeader =
            item.season !== lastSeason
              ? html`<nuxy-section-header
                  label=${t('episodes.season', { season: item.season })}
                ></nuxy-section-header>`
              : nothing
          lastSeason = item.season
          return html`
            ${seasonHeader}
            <nuxy-list-item
              ?active=${idx === selectedIndex}
              @click=${() => c.setSelectedIndex(idx)}
              @dblclick=${() => c.openEpisode(item)}
            >
              <nuxy-media-preview
                layout="horizontal"
                size="sm"
                thumbnail=${item.thumbnail}
                thumbnail-fallback=${item.thumbnailFallback}
                placeholder-icon="video"
                title=${`${pad(item.season, item.episode)}${item.title ? ` · ${item.title}` : ''}`}
                footer-text=${formatDate(item.released)}
              ></nuxy-media-preview>
            </nuxy-list-item>
          `
        })}
      </nuxy-list>
    `
  }

  private streamTitle(item: StreamResult): string {
    const c = this.controller!
    return item.description || item.name || c.t.t('streams.unnamed')
  }

  private renderStreamList(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const streams = c.filteredStreams
    const { copiedId, selectedIndex } = c.state
    if (streams.length === 0) {
      return html`<nuxy-empty-state message=${t('streams.filteredEmpty')}></nuxy-empty-state>`
    }
    return html`
      <nuxy-list active-index=${selectedIndex}>
        ${streams.map((item: StreamResult, idx: number) => {
          const kind = item.kind === 'torrent' ? t('badge.torrent') : t('badge.debrid')
          const source = item.addonSource ? `${kind} · ${item.addonSource}` : kind
          const meta = item.description && item.name ? `${source} · ${item.name}` : source
          return html`
            <nuxy-list-item
              ?active=${idx === selectedIndex}
              @click=${() => c.setSelectedIndex(idx)}
            >
              <nuxy-list-item-body>
                <nuxy-list-item-text
                  ?active=${idx === selectedIndex}
                  variant=${copiedId === item.id ? 'success' : 'default'}
                >
                  ${copiedId === item.id ? t('item.copied') : this.streamTitle(item)}
                </nuxy-list-item-text>
                <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        })}
      </nuxy-list>
    `
  }

  private renderRight(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { view, selectedIndex, loading } = c.state

    if (loading) return this.renderDetailSkeleton()

    if (selectedIndex < 0) {
      return html`<nuxy-empty-state message=${t('item.selectPrompt')}></nuxy-empty-state>`
    }

    if (view === 'streams') return this.renderStreamDetail()
    if (view === 'episodes') return this.renderEpisodeDetail()
    return this.renderMetaDetail()
  }

  private renderMetaDetail(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const list = c.isHomeScreen() ? c.homeMetaList() : c.currentMetaList()
    const meta = list[c.state.selectedIndex]
    if (!meta) return html`<nuxy-empty-state message=${t('item.selectPrompt')}></nuxy-empty-state>`
    const fav = isFavorited(c.state.favorites, meta.id)
    const rows = [
      {
        label: t('details.type'),
        value: meta.type === 'series' ? t('badge.series') : t('badge.movie'),
      },
      { label: t('details.year'), value: meta.year || '—' },
      { label: t('details.favorite'), value: fav ? t('details.yes') : t('details.no') },
      { label: t('details.id'), value: meta.id },
    ]
    return html`
      <div class="nuxy-stremio-detail-panel">
        ${meta.poster
          ? html`<div class="nuxy-stremio-detail-image nuxy-stremio-detail-image--poster">
              <img src=${meta.poster} alt="" loading="lazy" />
            </div>`
          : nothing}
        <nuxy-text size="sm" bold class="nuxy-stremio-title-text">${meta.name}</nuxy-text>
        <nuxy-properties-panel
          title=${t('details.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </div>
    `
  }

  private renderEpisodeDetail(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const ep = c.filteredEpisodes[c.state.selectedIndex]
    if (!ep) return html`<nuxy-empty-state message=${t('item.selectPrompt')}></nuxy-empty-state>`
    const rows = [
      { label: t('details.season'), value: String(ep.season) },
      { label: t('details.episode'), value: String(ep.episode) },
      { label: t('details.released'), value: formatDate(ep.released) },
    ]
    return html`
      <div class="nuxy-stremio-detail-panel">
        <nuxy-text size="sm" bold class="nuxy-stremio-title-text">
          ${pad(ep.season, ep.episode)}${ep.title ? ` · ${ep.title}` : ''}
        </nuxy-text>
        ${this.episodeDetailResolvedThumb
          ? html`<div class="nuxy-stremio-detail-image nuxy-stremio-detail-image--thumb">
              <img
                src=${this.episodeDetailResolvedThumb}
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
              />
            </div>`
          : this.episodeDetailThumbFailed
            ? html`<div
                class="nuxy-stremio-detail-image nuxy-stremio-detail-image--thumb nuxy-stremio-detail-image--placeholder"
              >
                <nuxy-icon name="video" size="32"></nuxy-icon>
              </div>`
            : this.episodeDetailThumbLoading
              ? html`<div class="nuxy-stremio-detail-image nuxy-stremio-detail-image--thumb"></div>`
              : nothing}
        ${ep.overview
          ? html`<nuxy-text size="xs" class="nuxy-stremio-overview">${ep.overview}</nuxy-text>`
          : nothing}
        <nuxy-properties-panel
          title=${t('details.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </div>
    `
  }

  private renderStreamDetail(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const stream = c.filteredStreams[c.state.selectedIndex]
    if (!stream)
      return html`<nuxy-empty-state message=${t('item.selectPrompt')}></nuxy-empty-state>`
    const isCopied = c.state.copiedId === stream.id
    const link = stream.magnet ?? stream.url ?? ''
    const rows = [
      {
        label: t('details.source'),
        value: stream.kind === 'torrent' ? t('badge.torrent') : t('badge.debrid'),
      },
      { label: t('details.quality'), value: stream.name || '—' },
      ...(stream.addonSource ? [{ label: t('details.addon'), value: stream.addonSource }] : []),
    ]
    return html`
      <div class="nuxy-stremio-detail-panel">
        <nuxy-text
          size="sm"
          bold
          variant=${isCopied ? 'success' : 'default'}
          class="nuxy-stremio-title-text"
        >
          ${isCopied ? t('item.copied') : this.streamTitle(stream)}
        </nuxy-text>
        <nuxy-properties-panel
          title=${t('details.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
        <nuxy-text size="xs" mono class="nuxy-stremio-link-text">
          ${link.slice(0, 100)}${link.length > 100 ? '…' : ''}
        </nuxy-text>
      </div>
    `
  }
}
