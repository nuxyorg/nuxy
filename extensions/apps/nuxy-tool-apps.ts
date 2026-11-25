import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { prefersReducedMotion, SLIDE_MS, slidePages } from '../shared/slide.ts'
import { AppsController } from './controller.ts'
import type { AppsSection, ListedApp } from './types.ts'
import { iconForSection } from './utils/category-icons.ts'
import { SECTION_ALL, SECTION_FAVORITES } from './utils/filter.ts'

const FILL = 'display:flex;flex-direction:column;flex:1;min-height:0;height:100%'
/** Category rail — a bit wider than the compact Symbols collapse width. */
const SIDEBAR_WIDTH = '10.5rem'
/** Stacks current + leaving app lists for the Settings-style vertical slide. */
const VIEWPORT = 'display:grid;min-height:0;height:100%;overflow:hidden;align-content:start'
const PAGE = 'grid-area:1/1;min-width:0;min-height:0;overflow:auto;will-change:transform,opacity'

interface AppsPageSnapshot {
  apps: ListedApp[]
  section: AppsSection
  query: string
  iconUrls: Record<string, string>
  selectedIndex: number
  focus: 'sidebar' | 'list'
}

@customElement('nuxy-tool-apps')
export class NuxyToolAppsElement extends LitElement implements NuxyToolElement {
  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: AppsController | null = null
  private _query = ''
  /** Page whose list is sliding out; kept until the animation ends. */
  private leaving: AppsPageSnapshot | null = null
  /** Consumed in `updated` so a mid-slide reload does not restart the WAAPI. */
  private pendingSlide: 1 | -1 | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastSection: AppsSection | null = null
  private lastPage: AppsPageSnapshot | null = null
  private currentPageEl: HTMLElement | null = null
  private leavingPageEl: HTMLElement | null = null

  protected createRenderRoot(): HTMLElement {
    return this
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new AppsController(() => this.onControllerUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    this.leaving = null
    this.pendingSlide = null
    this.lastSection = null
    this.lastPage = null
    this.controller?.disconnect()
    this.controller = null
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

  private onControllerUpdate(): void {
    const c = this.controller
    if (!c) return
    const next = c.state.section
    const dir = c.state.slideDir
    if (
      dir !== null &&
      this.lastSection !== null &&
      this.lastSection !== next &&
      this.lastPage &&
      this.lastPage.apps.length > 0 &&
      !prefersReducedMotion()
    ) {
      this.leaving = this.lastPage
      this.pendingSlide = dir
    }
    this.lastSection = next
    // Keep the last non-empty list so a fast rail move still has a page to slide out
    // while the next section's IPC result is in flight.
    if (c.state.apps.length > 0) {
      this.lastPage = {
        apps: c.state.apps,
        section: next,
        query: c.state.query,
        iconUrls: { ...c.state.iconUrls },
        selectedIndex: c.state.selectedIndex,
        focus: c.state.focus,
      }
    }
    this.requestUpdate()
  }

  protected updated(): void {
    const c = this.controller
    const dir = this.pendingSlide
    if (!c || !this.leaving || dir === null) return
    this.pendingSlide = null
    slidePages(this.currentPageEl, this.leavingPageEl, dir)
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null
      this.leaving = null
      c.clearSlideDir()
      this.requestUpdate()
    }, SLIDE_MS)
  }

  render() {
    if (!this.controller) return nothing
    const { apps, query, loading, error, section, selectedIndex, focus, iconUrls } =
      this.controller.state
    const t = this.controller.t.t

    if (loading && this.controller.state.categories.length === 0 && apps.length === 0) {
      return html`<nuxy-empty-state message=${t('empty.loading')}></nuxy-empty-state>`
    }

    if (error && apps.length === 0 && this.controller.state.categories.length === 0) {
      return html`<nuxy-empty-state message=${error}></nuxy-empty-state>`
    }

    const current: AppsPageSnapshot = {
      apps,
      section,
      query,
      iconUrls,
      selectedIndex,
      focus,
    }

    return html`
      <div style="${FILL};flex-direction:row;min-height:0">
        ${this.renderSidebar()}
        <div style="flex:1;min-width:0;min-height:0;height:100%;${VIEWPORT}">
          <div
            style=${PAGE}
            ${ref((el) => {
              this.currentPageEl = el as HTMLElement | null
            })}
          >
            ${this.renderAppsPage(current, true)}
          </div>
          ${this.leaving
            ? html`<div
                style=${PAGE}
                aria-hidden="true"
                ${ref((el) => {
                  this.leavingPageEl = el as HTMLElement | null
                })}
              >
                ${this.renderAppsPage(this.leaving, false)}
              </div>`
            : nothing}
        </div>
      </div>
    `
  }

  private renderSidebar(): TemplateResult {
    const c = this.controller!
    const sections = c.sections
    const { focus, sidebarIndex, section } = c.state
    const sidebarFocused = focus === 'sidebar'

    // Same pattern as Symbols: the wrapper is the scroll parent (`overflow-y: auto`)
    // so nuxy-list look-ahead / scroll-into-view actually move the rail.
    return html`
      <div
        style="box-sizing:border-box;height:100%;min-height:0;flex:0 0 auto;width:${SIDEBAR_WIDTH};overflow-x:hidden;overflow-y:auto;border-right:1px solid var(--border-color)"
      >
        <nuxy-list
          compact
          active-index=${sidebarFocused ? sidebarIndex : -1}
          current-index=${sidebarIndex}
          scroll-lookahead="48"
          aria-label=${c.t.t('actions.categories')}
        >
          ${sections.map((id, idx) => this.renderSidebarItem(id, idx, section, sidebarFocused))}
        </nuxy-list>
      </div>
    `
  }

  private renderSidebarItem(
    id: AppsSection,
    idx: number,
    active: AppsSection,
    sidebarFocused: boolean
  ): TemplateResult {
    const c = this.controller!
    const label = c.sectionLabel(id)
    const icon = iconForSection(id)
    return html`
      <nuxy-list-item
        ?active=${sidebarFocused && idx === c.state.sidebarIndex}
        title=${label}
        @click=${() => c.selectSection(id, { focusList: true })}
      >
        <nuxy-item-leading size="sm">
          <nuxy-icon name=${icon}></nuxy-icon>
        </nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text
            ?active=${id === active}
            style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
            >${label}</nuxy-list-item-text
          >
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderAppsPage(page: AppsPageSnapshot, live: boolean): TemplateResult | typeof nothing {
    const c = this.controller!
    const t = c.t.t
    const { apps, query, section, selectedIndex, focus, iconUrls } = page
    const loading = live && c.state.loading && apps.length === 0

    if (loading) {
      return html`<nuxy-empty-state start message=${t('empty.loading')}></nuxy-empty-state>`
    }

    if (apps.length === 0) {
      const hasFilter = !!query.trim() || section !== SECTION_ALL
      const message =
        section === SECTION_FAVORITES && !query.trim()
          ? t('empty.noFavorites')
          : hasFilter
            ? t('empty.noMatches')
            : t('empty.none')
      const hint =
        section === SECTION_FAVORITES && !query.trim()
          ? t('empty.noFavoritesHint')
          : hasFilter
            ? t('empty.noMatchesHint')
            : t('empty.noneHint')
      return html`<nuxy-empty-state start message=${message} hint=${hint}></nuxy-empty-state>`
    }

    const listFocused = focus === 'list'
    return html`
      <nuxy-list
        active-index=${listFocused ? selectedIndex : -1}
        current-index=${selectedIndex}
        scroll-lookahead="48"
        scroll-speed="0.15"
      >
        ${apps.map((app, idx) => this.renderItem(app, idx, listFocused, selectedIndex, iconUrls))}
      </nuxy-list>
    `
  }

  private renderItem(
    app: ListedApp,
    idx: number,
    listFocused: boolean,
    selectedIndex: number,
    iconUrls: Record<string, string>
  ): TemplateResult {
    const t = this.controller!.t.t
    const iconUrl = iconUrls[app.id]
    const meta = [
      t(`source.${app.source}`),
      app.categories.slice(0, 2).join(', '),
      app.favorite ? '★' : '',
    ]
      .filter(Boolean)
      .join(' · ')

    return html`
      <nuxy-list-item
        ?active=${listFocused && idx === selectedIndex}
        @click=${() => this.controller?.setSelectedIndex(idx)}
        @dblclick=${() => this.controller?.handleOpen(app)}
      >
        <nuxy-item-leading size="md">
          ${iconUrl
            ? html`<img
                src=${iconUrl}
                alt=""
                style="width:100%;height:100%;object-fit:contain;display:block"
              />`
            : html`<nuxy-icon name="grid"></nuxy-icon>`}
        </nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${listFocused && idx === selectedIndex}
            >${app.name}</nuxy-list-item-text
          >
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}
