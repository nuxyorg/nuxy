import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { HomeAssistantController } from './controller.ts'
import { acCardStyles, isEntityOn, renderAcCard, type AcCardContext } from './ac-card-view.ts'
import { connectionErrorView } from './utils/connection-error.ts'
import { formatEntityMeta, primaryAction } from './utils/domains.ts'
import type { ClimateControl } from './utils/climate-controls.ts'
import { tempAdjustable } from './utils/samsung-ac.ts'
import type { HaEntity } from './types.ts'
import type { SpatialItem } from './utils/spatial-nav.ts'
import { focusTarget, ringPose, ringStyle } from './utils/focus-ring.ts'

const TAG = 'nuxy-tool-home-assistant'

/** Plain on/off entities: their tiles get the same switch as the AC's Controls. */
const SWITCH_DOMAINS = new Set(['light', 'switch', 'fan', 'input_boolean'])

/**
 * CSS zoom applied to `el` (document zoom from Settings, plus any nested zoom).
 * Client rects include it; inline lengths are multiplied by it again.
 */
function effectiveZoom(el: Element): number {
  const z = (el as Element & { currentCSSZoom?: number }).currentCSSZoom
  if (typeof z === 'number' && z > 0) return z
  const raw = document.documentElement.style.zoom
  const n = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw)
  return Number.isFinite(n) && n > 0 ? n : 1
}

const busy = (extra = ''): TemplateResult =>
  html`<span class="nuxy-ha-busy ${extra}" aria-hidden="true"></span>`

@customElement(TAG)
export class NuxyToolHomeAssistantElement extends LitElement implements NuxyToolElement {
  static styles = [
    css`
      :host {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
      }

      .nuxy-ha-panel {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: var(--space-2);
      }

      .nuxy-ha-panel--centered {
        justify-content: center;
        align-items: center;
      }

      .nuxy-ha-grid {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        grid-auto-flow: row dense;
        gap: 10px;
        width: 100%;
        align-items: stretch;
      }

      .nuxy-ha-tile {
        appearance: none;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--space-2);
        width: 100%;
        min-height: 92px;
        padding: var(--space-4);
        box-sizing: border-box;
        margin: 0;
        border-radius: var(--radius-xl);
        border: 1px solid var(--syntax-comment);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition:
          background var(--motion-duration-fast) var(--motion-ease-standard),
          border-color var(--motion-duration-fast) var(--motion-ease-standard),
          opacity var(--motion-duration-moderate) var(--motion-ease-standard),
          filter var(--motion-duration-moderate) var(--motion-ease-standard);
      }

      .nuxy-ha-tile:hover {
        background: rgba(255, 255, 255, 0.01);
        border-color: var(--control-accent);
      }

      /* "On" is shown by the switch and state line, not by tinting the whole tile. */
      .nuxy-ha-tile__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        width: 100%;
      }

      .nuxy-ha-tile--on .nuxy-ha-tile__state--switch {
        color: var(--control-accent);
        opacity: 1;
      }

      .nuxy-ha-tile--active {
        border-color: var(--control-accent);
        box-shadow: 0 0 0 1px var(--control-accent);
      }

      .nuxy-ha-tile__domain {
        font-size: var(--font-xs);
        opacity: 0.5;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }

      .nuxy-ha-tile__name {
        font-size: var(--font-sm);
        font-weight: 600;
        line-height: 1.25;
        overflow: hidden;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
      }

      .nuxy-ha-tile__state {
        font-size: var(--font-xs);
        opacity: 0.75;
        font-variant-numeric: tabular-nums;
      }

      /* —— Climate card: 3 of 5 columns (not a 50/50 split); tiles fill the other two —— */
      .nuxy-ha-climate {
        position: relative;
        grid-column: span 3;
        grid-row: span 3;
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        width: 100%;
        min-height: 0;
        padding: var(--space-3) var(--space-4);
        box-sizing: border-box;
        margin: 0;
        border-radius: var(--radius-xl);
        border: 1px solid var(--syntax-comment);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition:
          background var(--motion-duration-normal) var(--motion-ease-standard),
          border-color var(--motion-duration-normal) var(--motion-ease-standard),
          opacity var(--motion-duration-moderate) var(--motion-ease-standard),
          filter var(--motion-duration-moderate) var(--motion-ease-standard);
      }

      /*
     * Inside an AC card (Enter), everything else recedes so it is clear arrows and
     * +/− only act on that card. Dimmed tiles stay clickable (click leaves the card).
     */
      .nuxy-ha-grid--detail > :not(.nuxy-ha-climate--focused) {
        opacity: 0.28;
        filter: saturate(0.4);
      }

      .nuxy-ha-grid--detail > :not(.nuxy-ha-climate--focused):hover {
        opacity: 0.6;
      }

      /* Same hover / selected treatment as the entity tiles. */
      .nuxy-ha-climate:hover {
        background: rgba(255, 255, 255, 0.01);
        border-color: var(--control-accent);
      }

      /* Off: header + summary + readings only, so fewer tile rows beside it. */
      .nuxy-ha-climate--off {
        grid-row: span 2;
      }

      /* Own stacking layer so the preset list can overlap the tiles below the card. */
      .nuxy-ha-climate--focused {
        z-index: 1;
      }

      .nuxy-ha-climate--selected,
      .nuxy-ha-climate--focused {
        border-color: var(--control-accent);
        box-shadow: 0 0 0 1px var(--control-accent);
      }

      /*
     * Keyboard focus: one ring per card that slides between controls (offset from the
     * control, so it never reads as the filled "on" state). Positioned from JS; the
     * transition uses --motion-transform-duration, so it snaps under reduced/off.
     */
      .nuxy-ha-focus-ring {
        position: absolute;
        left: 0;
        top: 0;
        z-index: 2;
        box-sizing: border-box;
        border: 2px solid var(--control-accent);
        pointer-events: none;
        opacity: 0;
        will-change: transform, width, height;
        transition:
          transform var(--motion-transform-duration) var(--motion-ease-out),
          width var(--motion-transform-duration) var(--motion-ease-out),
          height var(--motion-transform-duration) var(--motion-ease-out),
          border-radius var(--motion-transform-duration) var(--motion-ease-out),
          opacity var(--motion-duration-fast) var(--motion-ease-standard);
      }

      .nuxy-ha-focus-ring--visible {
        opacity: 1;
      }

      /* Sent, waiting for Home Assistant: label breathes, spinner badge on the corner. */
      .nuxy-ha-pending-label {
        animation: nuxy-ha-pulse 1.2s var(--motion-ease-standard) infinite;
      }

      .nuxy-ha-busy {
        display: inline-block;
        width: 10px;
        height: 10px;
        box-sizing: border-box;
        flex-shrink: 0;
        border-radius: 50%;
        border: 1.5px solid currentColor;
        border-right-color: transparent;
        animation: nuxy-ha-spin 0.7s linear infinite;
      }

      .nuxy-ha-busy--badge {
        position: absolute;
        top: -5px;
        right: -5px;
        width: 12px;
        height: 12px;
        color: var(--control-accent);
        background: var(--bg-base, #000);
        box-shadow: 0 0 0 2px var(--bg-base, #000);
      }

      .nuxy-ha-busy--lg {
        width: 14px;
        height: 14px;
        border-width: 2px;
      }

      @keyframes nuxy-ha-spin {
        to {
          transform: rotate(360deg);
        }
      }

      @keyframes nuxy-ha-pulse {
        50% {
          opacity: 0.45;
        }
      }

      :host-context(:root[data-animations='reduced']) .nuxy-ha-busy {
        animation-duration: 1.6s;
      }

      :host-context(:root[data-animations='off']) .nuxy-ha-busy,
      :host-context(:root[data-animations='off']) .nuxy-ha-pending-label {
        animation: none;
      }

      @keyframes nuxy-ha-menu-in {
        from {
          opacity: 0;
          transform: translateY(calc(-4px * var(--motion-distance, 1)));
        }
      }

      .nuxy-ha-climate__track {
        position: relative;
        flex-shrink: 0;
        width: 30px;
        height: 18px;
        box-sizing: border-box;
        border-radius: 9px;
        background: color-mix(in srgb, var(--text-primary) 16%, transparent);
        transition: background var(--motion-duration-moderate) var(--motion-ease-standard);
      }

      .nuxy-ha-climate__toggle--on .nuxy-ha-climate__track,
      .nuxy-ha-tile--on .nuxy-ha-climate__track {
        background: var(--control-accent);
      }

      .nuxy-ha-climate__thumb {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 14px;
        height: 14px;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        background: var(--text-primary);
        color: var(--control-accent);
        transition: transform var(--motion-transform-duration, 150ms) var(--motion-ease-standard);
      }

      .nuxy-ha-climate__toggle--on .nuxy-ha-climate__thumb,
      .nuxy-ha-tile--on .nuxy-ha-climate__thumb {
        transform: translateX(12px);
      }

      .nuxy-ha-climate__thumb .nuxy-ha-busy {
        width: 10px;
        height: 10px;
      }

      .nuxy-ha-tile__state {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
      }

      /* Loading skeleton: the real layout as pulsing blocks */
      .nuxy-ha-skel {
        display: block;
        border-radius: var(--radius-sm);
        background: color-mix(in srgb, var(--text-primary) 7%, transparent);
        animation: nuxy-ha-pulse 1.4s var(--motion-ease-standard) infinite;
      }

      .nuxy-ha-skel--ring {
        width: 116px;
        height: 116px;
        border-radius: 50%;
        background: transparent;
        border: 10px solid color-mix(in srgb, var(--text-primary) 7%, transparent);
        box-sizing: border-box;
      }

      .nuxy-ha-skel-card,
      .nuxy-ha-skel-tile {
        cursor: default;
      }

      .nuxy-ha-skel-row {
        display: flex;
        align-items: center;
        gap: var(--space-3);
      }

      .nuxy-ha-skel-body {
        display: grid;
        grid-template-columns: 156px minmax(0, 1fr);
        gap: var(--space-4);
        margin-top: var(--space-2);
      }

      .nuxy-ha-skel-col {
        display: flex;
        flex-direction: column;
        gap: var(--space-4);
      }

      .nuxy-ha-skel-col--center {
        align-items: center;
      }

      :host-context(:root[data-animations='off']) .nuxy-ha-skel {
        animation: none;
      }
    `,
    acCardStyles,
  ]

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: HomeAssistantController | null = null
  private _query = ''
  private _resizeObserver: ResizeObserver | null = null
  private _gridEl: HTMLElement | null = null
  private _lastScrolled: HTMLElement | null = null

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.controller = new HomeAssistantController(() => this.requestUpdate())
    this.controller.setLayoutProvider({
      controls: () => this.navItems('controls'),
      tiles: () => this.navItems('tiles'),
    })
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    // Gauge thumb slides on its own rAF; keep the focus ring locked to it.
    this.addEventListener('nuxy-gauge-frame', this.onGaugeFrame)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.removeEventListener('nuxy-gauge-frame', this.onGaugeFrame)
    this._resizeObserver?.disconnect()
    this._resizeObserver = null
    this._gridEl = null
    this.controller?.disconnect()
    this.controller = null
  }

  private onGaugeFrame = (): void => {
    if (this._ringTarget?.dataset.navId !== 'temp') return
    this.placeFocusRing(this._ringTarget, { resize: true })
  }

  private onGridRef = (el: Element | undefined): void => {
    const grid = (el as HTMLElement | undefined) ?? null
    if (grid === this._gridEl) return
    this._resizeObserver?.disconnect()
    this._gridEl = grid
    if (!grid || !this.controller) return
    this._resizeObserver = new ResizeObserver(() => this.syncGridCols(grid))
    this._resizeObserver.observe(grid)
    this.syncGridCols(grid)
  }

  private syncGridCols(grid: HTMLElement): void {
    if (!this.controller) return
    const style = getComputedStyle(grid)
    const cols = style.gridTemplateColumns.split(' ').filter(Boolean).length || 1
    this.controller.setGridCols(cols)
    this.placeFocusRing(this._ringTarget, { resize: true })
  }

  private onTileClick(index: number): void {
    if (!this.controller) return
    if (this.controller.state.detailEntityId) this.controller.exitDetail()
    this.controller.setSelectedIndex(index)
    const item = this.controller.filteredEntities[index]
    if (!item) return
    if (item.domain === 'climate') {
      this.controller.enterDetail(item.entityId)
      return
    }
    const action = primaryAction(item)
    if (action) void this.controller.runAction(item, action)
  }

  /** Nav targets registered via `ref(this.trackNav)`; detached ones are pruned on read. */
  private navEls = new Set<HTMLElement>()

  private trackNav = (el: Element | undefined): void => {
    if (el instanceof HTMLElement) this.navEls.add(el)
  }

  private liveNavEls(): HTMLElement[] {
    const live: HTMLElement[] = []
    for (const el of this.navEls) {
      if (el.isConnected) live.push(el)
      else this.navEls.delete(el)
    }
    return live
  }

  /** Visible boxes of nav targets, for arrow keys that follow real positions. */
  private navItems(kind: 'controls' | 'tiles'): SpatialItem[] {
    const items: SpatialItem[] = []
    for (const el of this.liveNavEls()) {
      const id = kind === 'controls' ? el.dataset.navId : el.dataset.navTile
      if (!id) continue
      if (kind === 'controls' && !el.closest('.nuxy-ha-climate--focused')) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      items.push({ id, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } })
    }
    return items
  }

  /** Keeps the keyboard target on screen when arrows move it out of the scroll area. */
  protected updated(): void {
    const c = this.controller
    if (!c) return
    const focusId = c.state.detailEntityId
      ? c.climateControlRows()[c.state.climateFocusRow]?.[c.state.climateFocusCol]?.id
      : undefined
    const tile = c.state.selectedIndex >= 0 ? String(c.state.selectedIndex) : undefined
    const target =
      this.liveNavEls().find((el) =>
        focusId
          ? el.dataset.navId === focusId && !!el.closest('.nuxy-ha-climate--focused')
          : tile != null && el.dataset.navTile === tile
      ) ?? null
    if (target && target !== this._lastScrolled) target.scrollIntoView({ block: 'nearest' })
    this._lastScrolled = target
    this.placeFocusRing(focusId ? target : null)
  }

  private _ring: HTMLElement | null = null
  /** Ring element the last pose was applied to; a new one (card re-entered) snaps. */
  private _ringPlaced: HTMLElement | null = null
  private _ringPose = ''
  private _ringTarget: HTMLElement | null = null

  private ringRef = (el: Element | undefined): void => {
    this._ring = el instanceof HTMLElement ? el : null
  }

  /**
   * Slides the card's focus ring onto `target`. First placement and layout-only
   * changes (resize, a section expanding) snap; moving to another control animates.
   */
  private placeFocusRing(target: HTMLElement | null, opts: { resize?: boolean } = {}): void {
    const ring = this._ring
    if (!ring || !ring.isConnected) return
    const card = ring.parentElement
    if (!target || !card) {
      ring.classList.remove('nuxy-ha-focus-ring--visible')
      return
    }
    // Temperature: hug the gauge thumb (arc point) with a circular ring.
    const cs = getComputedStyle(card)
    const focus = focusTarget(target)
    const pose = ringPose(
      card.getBoundingClientRect(),
      focus.rect,
      { left: parseFloat(cs.borderLeftWidth) || 0, top: parseFloat(cs.borderTopWidth) || 0 },
      focus.radius,
      effectiveZoom(card)
    )
    const style = ringStyle(pose)
    const key = JSON.stringify(style)
    const moved = target !== this._ringTarget
    if (key === this._ringPose && ring === this._ringPlaced) return
    const snap = ring !== this._ringPlaced || opts.resize === true || !moved
    if (snap) ring.style.transition = 'none'
    Object.assign(ring.style, style)
    if (snap) {
      void ring.offsetWidth // commit the jump before transitions come back
      ring.style.transition = ''
    }
    ring.classList.add('nuxy-ha-focus-ring--visible')
    this._ringPlaced = ring
    this._ringPose = key
    this._ringTarget = target
  }

  private pendingOn(entityId: string, controlId?: string): boolean {
    return this.controller?.isPending(entityId, controlId) ?? false
  }

  private onClimateCardClick(index: number): void {
    if (!this.controller) return
    const item = this.controller.filteredEntities[index]
    if (!item) return
    this.controller.setSelectedIndex(index)
    this.controller.enterDetail(item.entityId)
  }

  private onClimateControlClick(item: HaEntity, control: ClimateControl): void {
    if (!this.controller) return
    this.controller.enterDetail(item.entityId, control.id)
    void this.controller.runClimateControl(item, control)
  }

  private controlFocused(controlId: string, focused: boolean): boolean {
    if (!focused || !this.controller) return false
    const { climateFocusRow, climateFocusCol } = this.controller.state
    const rows = this.controller.climateControlRows()
    return rows[climateFocusRow]?.[climateFocusCol]?.id === controlId
  }

  render(): TemplateResult | typeof nothing {
    if (!this.controller) return nothing
    const t = this.controller.t.t
    const { error, query, loading, connectionState, actionError, entities } = this.controller.state

    if (loading && entities.length === 0) return this.renderSkeleton(t)

    if (error) {
      const view = connectionErrorView(connectionState, error, t)
      return html`<div class="nuxy-ha-panel nuxy-ha-panel--centered">
        <nuxy-alert variant="error">${view.message}</nuxy-alert>
        <nuxy-text size="xs" variant="muted">${view.hint}</nuxy-text>
        ${view.detail
          ? html`<nuxy-text size="xs" variant="muted">${view.detail}</nuxy-text>`
          : nothing}
      </div>`
    }

    const items = this.controller.filteredEntities
    if (items.length === 0) {
      const hasAny = entities.length > 0
      return html`
        <div class="nuxy-ha-panel nuxy-ha-panel--centered">
          <nuxy-empty-state
            message=${query && hasAny ? t('empty.noMatching') : t('empty.message')}
            hint=${query && hasAny ? '' : t('empty.hint')}
          ></nuxy-empty-state>
        </div>
      `
    }

    const { selectedIndex, pendingEntityId, detailEntityId } = this.controller.state

    return html`
      <div class="nuxy-ha-panel">
        ${actionError ? html`<nuxy-alert variant="error">${actionError}</nuxy-alert>` : nothing}
        <div
          class="nuxy-ha-grid ${detailEntityId ? 'nuxy-ha-grid--detail' : ''}"
          ${ref(this.onGridRef)}
        >
          ${items.map((item, idx) =>
            item.domain === 'climate'
              ? renderAcCard(
                  this.acCtx(item, idx, idx === selectedIndex, detailEntityId === item.entityId)
                )
              : this.renderTile(
                  item,
                  idx,
                  idx === selectedIndex && !detailEntityId,
                  pendingEntityId === item.entityId,
                  t
                )
          )}
        </div>
      </div>
    `
  }

  /** Context for the AC card view (ac-card-view.ts). */
  private acCtx(item: HaEntity, index: number, selected: boolean, focused: boolean): AcCardContext {
    const c = this.controller!
    return {
      item,
      index,
      selected,
      focused,
      controller: c,
      t: (key: string, vars?: Record<string, string | number>) => c.t.t(key, vars),
      isFocus: (id: string) => this.controlFocused(id, focused),
      isPending: (entityId: string, controlId?: string) => c.isPending(entityId, controlId),
      trackNav: this.trackNav,
      ringRef: this.ringRef,
      run: (control: ClimateControl) => this.onClimateControlClick(item, control),
      onCardClick: () => this.onClimateCardClick(index),
      onTempClick: () => this.onTempClick(index, item),
      onTempWheel: (e: WheelEvent) => this.onTempWheel(e, index, item),
    }
  }

  private onTempClick(index: number, item: HaEntity): void {
    if (!this.controller || !tempAdjustable(item)) return
    this.controller.setSelectedIndex(index)
    this.controller.enterDetail(item.entityId, 'temp')
    this.controller.startTempEdit()
  }

  /** Mouse wheel over the gauge steps the temperature (same debounced send). */
  private onTempWheel(e: WheelEvent, index: number, item: HaEntity): void {
    if (!this.controller || !tempAdjustable(item) || e.deltaY === 0) return
    e.preventDefault()
    if (this.controller.state.detailEntityId !== item.entityId) {
      this.onTempClick(index, item)
    } else if (this.controller.state.climateEdit !== 'temp') {
      this.controller.startTempEdit()
    }
    this.controller.nudgeTemperature(e.deltaY < 0 ? 1 : -1)
  }

  /** First open: the real layout as pulsing blocks (no centred message). */
  private renderSkeleton(t: (key: string) => string): TemplateResult {
    return html`
      <div class="nuxy-ha-panel" aria-busy="true" aria-label=${t('loading.message')}>
        <div class="nuxy-ha-grid">
          <div class="nuxy-ha-climate nuxy-ha-skel-card">
            <div class="nuxy-ha-skel-row">
              <span class="nuxy-ha-skel" style="width:48px;height:16px"></span>
              <span class="nuxy-ha-skel" style="width:120px;height:12px"></span>
              <span style="flex:1"></span>
              <span class="nuxy-ha-skel" style="width:120px;height:28px"></span>
              <span class="nuxy-ha-skel" style="width:28px;height:28px"></span>
            </div>
            <div class="nuxy-ha-skel-body">
              <div class="nuxy-ha-skel-col nuxy-ha-skel-col--center">
                <span class="nuxy-ha-skel nuxy-ha-skel--ring"></span>
                <span class="nuxy-ha-skel" style="width:140px;height:18px"></span>
                <span class="nuxy-ha-skel" style="width:160px;height:30px"></span>
              </div>
              <div class="nuxy-ha-skel-col">
                <span class="nuxy-ha-skel" style="width:56px;height:10px"></span>
                <span class="nuxy-ha-skel" style="width:100%;height:60px"></span>
                <span class="nuxy-ha-skel" style="width:56px;height:10px"></span>
                <span class="nuxy-ha-skel" style="width:100%;height:60px"></span>
              </div>
            </div>
          </div>
          ${[0, 1, 2, 3, 4, 5].map(
            () =>
              html`<div class="nuxy-ha-tile nuxy-ha-skel-tile">
                <span class="nuxy-ha-skel" style="width:56px;height:10px"></span>
                <span class="nuxy-ha-skel" style="width:110px;height:14px"></span>
                <span class="nuxy-ha-skel" style="width:40px;height:10px"></span>
              </div>`
          )}
        </div>
      </div>
    `
  }

  private renderTile(
    item: HaEntity,
    index: number,
    active: boolean,
    pending: boolean,
    t: (key: string) => string
  ): TemplateResult {
    const on = isEntityOn(item)
    const switchable = SWITCH_DOMAINS.has(item.domain)
    const confirming = this.pendingOn(item.entityId)
    const classes = [
      'nuxy-ha-tile',
      on ? 'nuxy-ha-tile--on' : '',
      active ? 'nuxy-ha-tile--active' : '',
    ]
      .filter(Boolean)
      .join(' ')

    return html`
      <button
        type="button"
        data-nav-tile=${String(index)}
        ${ref(this.trackNav)}
        class=${classes}
        title=${item.name}
        role=${switchable ? 'switch' : nothing}
        aria-checked=${switchable ? (on ? 'true' : 'false') : nothing}
        aria-busy=${confirming ? 'true' : 'false'}
        @click=${() => this.onTileClick(index)}
      >
        <div class="nuxy-ha-tile__head">
          <div class="nuxy-ha-tile__domain">${item.domain}</div>
          ${switchable
            ? html`<span class="nuxy-ha-climate__track" aria-hidden="true">
                <span class="nuxy-ha-climate__thumb">${confirming ? busy() : nothing}</span>
              </span>`
            : nothing}
        </div>
        <div class="nuxy-ha-tile__name">${item.name}</div>
        <div class="nuxy-ha-tile__state ${switchable ? 'nuxy-ha-tile__state--switch' : ''}">
          ${pending
            ? html`<nuxy-shimmer-text size="xs" text=${t('pending.updating')}></nuxy-shimmer-text>`
            : switchable
              ? html`<span class=${confirming ? 'nuxy-ha-pending-label' : ''}
                  >${confirming
                    ? t('pending.sending')
                    : on
                      ? t('climate.on')
                      : t('climate.off')}</span
                >`
              : confirming
                ? html`${busy()}<span class="nuxy-ha-pending-label"
                      >${formatEntityMeta(item)}</span
                    >`
                : formatEntityMeta(item)}
        </div>
      </button>
    `
  }
}
