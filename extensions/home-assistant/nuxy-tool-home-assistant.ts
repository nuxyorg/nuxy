import {
  LitElement,
  html,
  css,
  unsafeCSS,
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
import { planCardContent } from './utils/card-content.ts'
import {
  COLOR_PRESETS,
  brightnessPct,
  coverPosition,
  lightCapabilities,
} from './utils/domain-controls.ts'
import type { ClimateControl } from './utils/climate-controls.ts'
import { tempAdjustable } from './utils/samsung-ac.ts'
import type { HaEntity } from './types.ts'
import {
  addItemAt,
  countGridColumns,
  editGridSlots,
  footprint,
  gridStyle,
  type HaLayout,
} from './utils/layout.ts'
import type { SpatialItem } from './utils/spatial-nav.ts'
import { focusTarget, ringPose, ringStyle } from './utils/focus-ring.ts'
import { PROBLEM_STYLES, renderProblemBadge, renderProblemPopover } from './utils/problem-view.ts'
import { SECTION_STYLES, renderSectionPanel } from './section-view.ts'

/** Must match `.nuxy-ha-grid` track + gap. */
const GRID_ROW_PX = 108
const GRID_GAP_PX = 10
const SLIDE_MS = 450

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
        /* Fixed track size — AC is 3 rows, tiles 1; no content-driven row growth.
         * 108px fits 2×1 both (switch + primary + secondary) without clipping. */
        grid-auto-rows: 108px;
        grid-auto-flow: dense;
        gap: 10px;
        width: 100%;
        align-items: stretch;
      }

      .nuxy-ha-grid--edit .nuxy-ha-tile--hidden,
      .nuxy-ha-grid--edit .nuxy-ha-climate--hidden {
        opacity: 0.4;
        filter: saturate(0.35);
      }

      /* Empty cells you can move into (edit mode). */
      .nuxy-ha-slot {
        box-sizing: border-box;
        appearance: none;
        margin: 0;
        padding: 0;
        height: 100%;
        min-height: 0;
        border-radius: var(--radius-xl);
        border: 1px solid transparent;
        background: transparent;
        font: inherit;
        color: inherit;
        cursor: default;
        pointer-events: none;
        z-index: 0;
      }
      .nuxy-ha-slot--empty {
        border-color: color-mix(in srgb, var(--syntax-comment) 80%, transparent);
        border-style: dashed;
        background: color-mix(in srgb, var(--text-primary) 5%, transparent);
        cursor: pointer;
        pointer-events: auto;
      }
      .nuxy-ha-slot--focus {
        border-color: var(--accent);
        border-style: solid;
        background: color-mix(in srgb, var(--accent) 12%, transparent);
      }
      .nuxy-ha-slot--preview {
        z-index: 2;
        outline: 2px dashed color-mix(in srgb, var(--accent) 70%, transparent);
        outline-offset: -2px;
      }
      .nuxy-ha-slot__plus {
        display: grid;
        place-items: center;
        height: 100%;
        font-size: 1.5rem;
        color: var(--accent);
      }
      .nuxy-ha-slot__preview {
        display: grid;
        place-items: center;
        height: 100%;
        padding: 4px;
        font-size: 0.75rem;
        text-align: center;
        color: var(--accent);
      }
      .nuxy-ha-add-picker {
        position: absolute;
        inset: 0;
        z-index: 5;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 8px;
        overflow: auto;
        background: color-mix(in srgb, var(--bg-primary) 92%, transparent);
        backdrop-filter: blur(8px);
      }
      .nuxy-ha-add-picker__row {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
      }
      .nuxy-ha-add-picker__row--active,
      .nuxy-ha-add-picker__row:hover {
        background: color-mix(in srgb, var(--accent) 16%, transparent);
      }
      .nuxy-ha-add-picker__domain {
        opacity: 0.6;
        font-size: 0.85em;
      }

      .nuxy-ha-grid--edit .nuxy-ha-tile,
      .nuxy-ha-grid--edit .nuxy-ha-climate {
        z-index: 1;
        /* Cover slots underneath; no CSS transition — WAAPI owns the slide. */
        background: var(--bg-base);
        transition: none;
      }

      /* Shift-move WAAPI: selected card on top, peers also slide (swap). */
      .nuxy-ha-grid--edit .nuxy-ha-sliding-peer {
        z-index: 3;
        will-change: transform;
      }

      .nuxy-ha-grid--edit .nuxy-ha-sliding {
        z-index: 5;
        will-change: transform;
        box-shadow: 0 8px 24px color-mix(in srgb, #000 45%, transparent);
      }

      .nuxy-ha-grid--edit .nuxy-ha-climate__track,
      .nuxy-ha-grid--edit .nuxy-ha-climate__thumb {
        transition: none;
      }

      .nuxy-ha-layout-badge {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 2;
        font-size: var(--font-xs);
        font-weight: 600;
        letter-spacing: 0.02em;
        padding: 2px 6px;
        border-radius: var(--radius-sm);
        background: color-mix(in srgb, var(--control-accent) 18%, transparent);
        color: var(--control-accent);
        pointer-events: none;
      }

      .nuxy-ha-tile--dimmed,
      .nuxy-ha-climate--dimmed {
        opacity: 0.55;
        transition: opacity var(--motion-duration-moderate, 200ms) var(--motion-ease-out, ease);
      }

      .nuxy-ha-link-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: var(--font-xs);
        font-weight: 600;
        letter-spacing: 0.02em;
        padding: 2px 8px;
        border-radius: var(--radius-full, 999px);
        border: 1px solid color-mix(in srgb, var(--syntax-comment) 50%, transparent);
        color: var(--text-secondary, var(--syntax-comment));
        background: color-mix(in srgb, var(--bg-base) 70%, transparent);
        white-space: nowrap;
        pointer-events: none;
      }

      .nuxy-ha-link-chip--compact {
        padding: 2px 6px;
      }

      .nuxy-ha-climate--dimmed button,
      .nuxy-ha-climate--dimmed [role='slider'],
      .nuxy-ha-climate--dimmed [role='listbox'] {
        pointer-events: none;
      }

      .nuxy-ha-tile {
        appearance: none;
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: flex-start;
        gap: var(--space-1);
        width: 100%;
        height: 100%;
        min-height: 0;
        overflow: hidden;
        padding: var(--space-3);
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

      /* 2×1: left column ≈ 1×1, sparkline fills the right half. */
      .nuxy-ha-tile--split {
        flex-direction: row;
        align-items: stretch;
        gap: var(--space-3);
      }

      .nuxy-ha-tile__main {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: flex-start;
        gap: var(--space-1);
        flex: 1 1 0;
        min-width: 0;
        min-height: 0;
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
        flex-shrink: 0;
      }

      /* Problem badge + switch/chip share the top-right so the badge never overlays the track. */
      .nuxy-ha-tile__head-actions {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        flex-shrink: 0;
        margin-left: auto;
      }

      .nuxy-ha-tile--problems-open {
        z-index: 3;
      }

      .nuxy-ha-tile--problems-open .nuxy-ha-tile__head {
        position: relative;
        z-index: 6;
      }

      /* Opaque problems panel covering the tile body (head stays above). */
      .nuxy-ha-tile__problem-layer {
        position: absolute;
        inset: 0;
        z-index: 5;
        border-radius: inherit;
        background: linear-gradient(var(--bg-base, #111), var(--bg-base, #111)), #000;
        pointer-events: auto;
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
        flex-shrink: 0;
      }

      .nuxy-ha-tile__state {
        font-size: var(--font-xs);
        opacity: 0.75;
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
      }

      .nuxy-ha-tile__spark {
        display: block;
        width: 100%;
        height: 22px;
        margin-top: auto;
        flex-shrink: 0;
      }

      .nuxy-ha-tile__spark--side {
        flex: 1 1 0;
        align-self: stretch;
        width: auto;
        min-width: 0;
        min-height: 0;
        margin-top: 0;
        --sparkline-height: 100%;
      }
      .nuxy-ha-tile__metrics {
        display: flex;
        flex-direction: column;
        gap: 2px;
        width: 100%;
        /* Never compress rows — overlapping values looked like ghosted text. */
        flex-shrink: 0;
        font-size: var(--font-xs);
        font-variant-numeric: tabular-nums;
        line-height: 1.25;
      }

      .nuxy-ha-tile__metric {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: var(--space-2);
        width: 100%;
        flex-shrink: 0;
        min-height: 1.25em;
      }

      .nuxy-ha-tile__metric-name {
        opacity: 0.55;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }

      .nuxy-ha-tile__fill {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 4px;
        background: color-mix(in srgb, var(--control-accent) 55%, transparent);
        pointer-events: none;
      }

      .nuxy-ha-tile__fill--cover {
        top: 0;
        bottom: auto;
        width: 4px;
        height: auto;
        left: 0;
        right: auto;
      }

      .nuxy-ha-tile__color-pop {
        position: absolute;
        left: 8px;
        right: 8px;
        bottom: 10px;
        z-index: 3;
        display: flex;
        gap: 4px;
        flex-wrap: wrap;
        padding: 6px;
        border-radius: var(--radius-md);
        background: var(--bg-elevated, var(--bg-primary));
        border: 1px solid var(--syntax-comment);
      }

      .nuxy-ha-tile__swatch {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 2px solid transparent;
      }

      .nuxy-ha-tile__swatch--active {
        border-color: var(--text-primary);
      }

      .nuxy-ha-tile__metric-value {
        opacity: 0.9;
        font-weight: 560;
        white-space: nowrap;
      }

      /* —— Climate card: footprint (3×3) comes from inline grid placement —— */
      .nuxy-ha-climate {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        width: 100%;
        min-height: 0;
        height: 100%;
        overflow: hidden;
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

      /* Off: visually compact; grid still reserves the full 3×3 footprint. */

      /* Own stacking layer so the preset list can overlap the tiles below the card. */
      .nuxy-ha-climate--focused {
        z-index: 1;
      }

      .nuxy-ha-climate--problems-open {
        z-index: 2;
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
    unsafeCSS(PROBLEM_STYLES),
    unsafeCSS(SECTION_STYLES),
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
  private _layoutKey = ''
  /** Entity id of the card that just moved (Shift+arrows). */
  private _pendingMoveId: string | null = null
  /** Layout before the latest Shift-move (for cell-based FLIP). */
  private _layoutBeforeMove: HaLayout | null = null
  /** Last committed layout — becomes `_layoutBeforeMove` on the next change. */
  private _layoutSnapshot: HaLayout | null = null
  private _slideAnims: Animation[] = []
  private _slideTimer: ReturnType<typeof setTimeout> | null = null
  /** Bumped on every slideSwap / cancel so stale finished callbacks no-op. */
  private _slideGen = 0
  /** Start translate of the active slide, per entity (for interrupt chaining). */
  private _slideFrom = new Map<string, { x: number; y: number }>()
  /** Mid-flight translate at interrupt time (before the grid jumps). */
  private _slideResidual = new Map<string, { x: number; y: number }>()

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
    this.cancelSlides()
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
    const cols = countGridColumns(style.gridTemplateColumns)
    this.controller.setGridCols(cols)
    this.placeFocusRing(this._ringTarget, { resize: true })
  }

  private onTileClick(index: number): void {
    if (!this.controller) return
    if (this.controller.state.detailEntityId) this.controller.exitDetail()
    this.controller.setSelectedIndex(index)
    if (this.controller.state.layoutEdit) return
    const item = this.controller.filteredEntities[index]
    if (!item) return
    if (item.domain === 'climate') {
      this.controller.openClimateCard(item.entityId)
      return
    }
    if (this.controller.actionsBlocked) {
      this.controller.guardOnline()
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

  /** Card roots with `data-entity-id` (tiles + AC), registered via `trackNav`. */
  private liveEntityEls(): HTMLElement[] {
    const seen = new Set<string>()
    const out: HTMLElement[] = []
    for (const el of this.liveNavEls()) {
      const id = el.dataset.entityId
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push(el)
    }
    return out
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

  protected willUpdate(): void {
    const c = this.controller
    if (!c?.state.layoutEdit) {
      if (this._layoutKey || this._slideAnims.length) this.cancelSlides()
      this._layoutKey = ''
      this._pendingMoveId = null
      this._layoutBeforeMove = null
      this._layoutSnapshot = null
      return
    }
    const key = JSON.stringify(c.state.layout.items)
    if (!this._layoutKey) {
      this._layoutKey = key
      this._layoutSnapshot = structuredClone(c.state.layout)
      return
    }
    if (key === this._layoutKey) return
    // Read live WAAPI transforms while the grid is still on the old cells.
    // Do NOT cancel here — cancel+restart happens sync in slideSwap before paint,
    // so rapid Shift+arrows chain instead of teleporting.
    this.stashSlideResiduals()
    this._layoutBeforeMove = this._layoutSnapshot
    this._layoutKey = key
    this._pendingMoveId = c.filteredEntities[c.state.selectedIndex]?.entityId ?? null
  }

  /** Keeps the keyboard target on screen when arrows move it out of the scroll area. */
  protected updated(): void {
    const c = this.controller
    if (!c) return
    const focusId = c.state.detailEntityId
      ? c.climateControlRows()[c.state.climateFocusRow]?.[c.state.climateFocusCol]?.id
      : undefined
    const tile = c.state.selectedIndex >= 0 ? String(c.state.selectedIndex) : undefined
    const moveId = this._pendingMoveId
    const before = this._layoutBeforeMove
    this._pendingMoveId = null
    this._layoutBeforeMove = null

    const target =
      (moveId
        ? (this.liveEntityEls().find((el) => el.dataset.entityId === moveId) ?? null)
        : null) ??
      this.liveNavEls().find((el) =>
        focusId
          ? el.dataset.navId === focusId && !!el.closest('.nuxy-ha-climate--focused')
          : tile != null && el.dataset.navTile === tile
      ) ??
      null

    if (moveId && target && before) {
      this.slideSwap(moveId, target, before, c.state.layout)
    } else if (target && target !== this._lastScrolled) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      this._lastScrolled = target
    } else {
      this._lastScrolled = target
    }

    this._layoutSnapshot = structuredClone(c.state.layout)
    this.placeFocusRing(focusId ? target : null)
  }

  private cancelSlides(): void {
    this._slideGen++
    if (this._slideTimer !== null) {
      clearTimeout(this._slideTimer)
      this._slideTimer = null
    }
    for (const a of this._slideAnims) a.cancel()
    this._slideAnims = []
    this._slideFrom.clear()
    this._slideResidual.clear()
    for (const el of this.liveEntityEls()) {
      el.classList.remove('nuxy-ha-sliding', 'nuxy-ha-sliding-peer')
    }
  }

  private readTranslate(el: HTMLElement): { x: number; y: number } {
    const raw = getComputedStyle(el).transform
    if (!raw || raw === 'none') return { x: 0, y: 0 }
    const m = new DOMMatrixReadOnly(raw)
    return { x: m.m41, y: m.m42 }
  }

  /**
   * Snapshot in-flight translates before the grid cells jump. Prefer our
   * tracked start + WAAPI progress (reliable); fall back to computed style.
   */
  private stashSlideResiduals(): void {
    this._slideResidual.clear()
    for (const el of this.liveEntityEls()) {
      const id = el.dataset.entityId
      if (!id) continue
      const from = this._slideFrom.get(id)
      let x = 0
      let y = 0
      if (from) {
        let progress = 0
        for (const anim of el.getAnimations()) {
          if (anim.playState !== 'running' && anim.playState !== 'finished') continue
          const p = anim.effect?.getComputedTiming().progress
          if (typeof p === 'number') {
            progress = p
            break
          }
        }
        x = from.x * (1 - progress)
        y = from.y * (1 - progress)
      } else {
        ;({ x, y } = this.readTranslate(el))
      }
      if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) this._slideResidual.set(id, { x, y })
    }
  }

  private cellPx(col: number, row: number, colW: number): { x: number; y: number } {
    return {
      x: (col - 1) * (colW + GRID_GAP_PX),
      y: (row - 1) * (GRID_ROW_PX + GRID_GAP_PX),
    }
  }

  /**
   * iOS-style swap via Web Animations. Offsets come from grid cells (not
   * getBoundingClientRect) so CSS zoom cannot stretch the path. Rapid moves
   * add the stashed mid-flight residual so the path chains instead of snapping.
   */
  private slideSwap(
    movedId: string,
    movedEl: HTMLElement,
    before: HaLayout,
    after: HaLayout
  ): void {
    const reduce =
      document.documentElement.getAttribute('data-animations') === 'off' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const residual = this._slideResidual
    this._slideResidual = new Map()

    // Invalidate prior slide's finished/timeout callbacks before cancelling —
    // otherwise cancel() resolves their Promise.all and finish() kills us.
    const gen = ++this._slideGen

    const finish = (): void => {
      if (gen !== this._slideGen) return
      this.cancelSlides()
      if (movedEl.isConnected) {
        movedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        this._lastScrolled = movedEl
      }
    }

    if (reduce || !this._gridEl) {
      residual.clear()
      finish()
      return
    }

    const cols = Math.max(1, this.controller?.state.gridCols ?? 5)
    const colW = (this._gridEl.clientWidth - GRID_GAP_PX * (cols - 1)) / cols
    const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

    if (this._slideTimer !== null) {
      clearTimeout(this._slideTimer)
      this._slideTimer = null
    }
    for (const a of this._slideAnims) a.cancel()
    this._slideAnims = []
    this._slideFrom.clear()

    const anims: Animation[] = []

    for (const el of this.liveEntityEls()) {
      const id = el.dataset.entityId
      if (!id) continue
      const prev = before.items[id]
      const next = after.items[id]
      const mid = residual.get(id) ?? { x: 0, y: 0 }

      let layoutDx = 0
      let layoutDy = 0
      if (prev && next && (prev.col !== next.col || prev.row !== next.row)) {
        const from = this.cellPx(prev.col, prev.row, colW)
        const to = this.cellPx(next.col, next.row, colW)
        layoutDx = from.x - to.x
        layoutDy = from.y - to.y
      }

      const dx = layoutDx + mid.x
      const dy = layoutDy + mid.y
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue

      el.classList.add(id === movedId ? 'nuxy-ha-sliding' : 'nuxy-ha-sliding-peer')
      this._slideFrom.set(id, { x: dx, y: dy })
      const anim = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }],
        { duration: SLIDE_MS, easing: ease, fill: 'both' }
      )
      anims.push(anim)
    }

    residual.clear()
    this._slideAnims = anims
    if (anims.length === 0) {
      finish()
      return
    }

    void Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(finish)
    this._slideTimer = setTimeout(finish, SLIDE_MS + 100)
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
    this.controller.setSelectedIndex(index)
    if (this.controller.state.layoutEdit) return
    const item = this.controller.filteredEntities[index]
    if (!item) return
    this.controller.enterDetail(item.entityId)
  }

  private onClimateControlClick(item: HaEntity, control: ClimateControl): void {
    if (!this.controller || this.controller.state.layoutEdit) return
    this.controller.enterDetail(item.entityId, control.id)
    void this.controller.runClimateControl(item, control)
  }

  private placementStyle(item: HaEntity): { gridColumn?: string; gridRow?: string } {
    const c = this.controller
    if (!c) return {}
    const spot = c.state.layout.items[item.entityId]
    if (!spot) return {}
    return gridStyle(spot, footprint(item, spot))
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

    const { selectedIndex, pendingEntityId, detailEntityId, layoutEdit, layout, gridCols } =
      this.controller.state
    const sizes = new Map(items.map((e) => [e.entityId, footprint(e, layout.items[e.entityId])]))
    const slots = layoutEdit ? editGridSlots(layout, sizes, gridCols, 2) : []
    const editCell = this.controller.state.editCell
    const addPicker = this.controller.state.addPicker
    const available = addPicker ? this.controller.addPickerEntities : []
    const editCellSpot = this.controller.state.editCell
    const boardSizes = new Map(
      entities.map((e) => [e.entityId, footprint(e, layout.items[e.entityId])])
    )
    const useAreas = available.some((e) => !!e.area)
    const pickerGroups = (() => {
      const map = new Map<string, typeof available>()
      for (const e of available) {
        const key = useAreas ? (e.area ?? e.domain) : e.domain
        const list = map.get(key) ?? []
        list.push(e)
        map.set(key, list)
      }
      return [...map.entries()].map(([key, group]) => ({
        key,
        kind: (useAreas && group.some((e) => e.area === key) ? 'area' : 'domain') as
          | 'area'
          | 'domain',
        group,
      }))
    })()

    const section = this.controller.sectionView
    const grid = html`
      <div
        class="nuxy-ha-grid ${detailEntityId ? 'nuxy-ha-grid--detail' : ''} ${layoutEdit
          ? 'nuxy-ha-grid--edit'
          : ''}"
        ${ref(this.onGridRef)}
      >
        ${slots.map((s) => {
          const focused = !!editCell && editCell.col === s.col && editCell.row === s.row && s.empty
          const preview =
            focused && addPicker ? available[this.controller?.state.addPickerIndex ?? 0] : undefined
          const previewFp = preview ? footprint(preview) : null
          return html`<button
            type="button"
            class="nuxy-ha-slot ${s.empty ? 'nuxy-ha-slot--empty' : ''} ${focused
              ? 'nuxy-ha-slot--focus'
              : ''} ${previewFp ? 'nuxy-ha-slot--preview' : ''}"
            style="grid-column:${s.col}${previewFp && previewFp.w > 1
              ? ` / span ${previewFp.w}`
              : ''};grid-row:${s.row}${previewFp && previewFp.h > 1
              ? ` / span ${previewFp.h}`
              : ''}"
            ?disabled=${!s.empty}
            tabindex=${s.empty && layoutEdit ? 0 : -1}
            @click=${() => {
              if (!s.empty || !this.controller) return
              this.controller.focusEditCell(s.col, s.row)
            }}
          >
            ${focused
              ? preview
                ? html`<span class="nuxy-ha-slot__preview">${preview.name}</span>`
                : html`<span class="nuxy-ha-slot__plus" aria-hidden="true">+</span>`
              : nothing}
          </button>`
        })}
        ${items.map((item, idx) => {
          const spot = this.controller?.state.layout.items[item.entityId]
          const fp = footprint(item, spot)
          const fullClimate = item.domain === 'climate' && fp.w >= 3 && fp.h >= 3
          // While an empty + cell is focused, keep selection for Shift+move but
          // don't paint the card as selected.
          const cardSelected = idx === selectedIndex && !editCell && !detailEntityId
          return fullClimate
            ? renderAcCard(this.acCtx(item, idx, cardSelected, detailEntityId === item.entityId))
            : this.renderTile(item, idx, cardSelected, pendingEntityId === item.entityId, t)
        })}
      </div>
    `

    return html`
      <div class="nuxy-ha-panel">
        ${actionError ? html`<nuxy-alert variant="error">${actionError}</nuxy-alert>` : nothing}
        <div class="nuxy-ha-stack">
          <div class="nuxy-ha-stack__grid ${section ? 'nuxy-ha-stack__grid--hidden' : ''}">
            ${grid}
          </div>
          ${section?.section === 'card'
            ? this.renderClimateCardSection(section.entityId, t)
            : section
              ? renderSectionPanel(this.controller, section, t)
              : nothing}
          ${addPicker
            ? html`<div class="nuxy-ha-add-picker" role="listbox">
                ${pickerGroups.map(({ key, kind, group }) => {
                  let entityOffset = available.findIndex((e) =>
                    kind === 'area' ? (e.area ?? e.domain) === key : e.domain === key
                  )
                  return html`<div class="nuxy-ha-add-picker__group">
                    <button
                      type="button"
                      class="nuxy-ha-add-picker__add-all"
                      @click=${() => this.controller?.addAllFromGroup({ kind, value: key })}
                    >
                      ${kind === 'area'
                        ? t('layout.addAllArea', { area: key })
                        : t('layout.addAllDomain', { domain: key })}
                    </button>
                    ${group.map((e) => {
                      const i = entityOffset++
                      const fitsHere =
                        !!editCellSpot &&
                        addItemAt(
                          layout,
                          e,
                          editCellSpot.col,
                          editCellSpot.row,
                          gridCols,
                          boardSizes
                        ) !== layout
                      return html`<button
                        type="button"
                        class="nuxy-ha-add-picker__row ${i === this.controller?.state.addPickerIndex
                          ? 'nuxy-ha-add-picker__row--active'
                          : ''} ${fitsHere ? '' : 'nuxy-ha-add-picker__row--disabled'}"
                        role="option"
                        ?disabled=${!fitsHere}
                        aria-selected=${i === this.controller?.state.addPickerIndex
                          ? 'true'
                          : 'false'}
                        @click=${() => {
                          if (!this.controller || !fitsHere) return
                          this.controller.selectAddPickerIndex(i)
                          this.controller.confirmAddPicker()
                        }}
                      >
                        <span>${e.name}</span>
                        <span class="nuxy-ha-add-picker__domain"
                          >${fitsHere ? (e.area ?? e.domain) : t('layout.doesNotFit')}</span
                        >
                      </button>`
                    })}
                  </div>`
                })}
              </div>`
            : nothing}
        </div>
      </div>
    `
  }

  /** Spec 04: full 3×3 climate card inside a drill-in section from a compact tile. */
  private renderClimateCardSection(
    entityId: string,
    t: (key: string, vars?: Record<string, string | number>) => string
  ): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const item = c.state.entities.find((e) => e.entityId === entityId)
    if (!item) return nothing
    const crumbs = c.breadcrumb()
    const idx = c.filteredEntities.findIndex((e) => e.entityId === entityId)
    return html`<div class="nuxy-ha-section" data-section="card">
      <header class="nuxy-ha-section__header">
        <button
          type="button"
          class="nuxy-ha-section__back"
          aria-label=${t('actions.back')}
          @click=${() => c.backView()}
        >
          ←
        </button>
        <div class="nuxy-ha-section__titles">
          <span class="nuxy-ha-section__crumb">${crumbs.join(' › ')}</span>
        </div>
      </header>
      <div class="nuxy-ha-section__body nuxy-ha-section__body--card">
        ${renderAcCard(this.acCtx(item, Math.max(0, idx), true, true))}
      </div>
    </div>`
  }

  /** Context for the AC card view (ac-card-view.ts). */
  private acCtx(item: HaEntity, index: number, selected: boolean, focused: boolean): AcCardContext {
    const c = this.controller!
    const place = this.placementStyle(item)
    const live = c.liveUi
    return {
      item,
      index,
      selected,
      focused,
      layoutEdit: c.state.layoutEdit,
      hidden: false,
      offline: live === 'disconnected',
      reconnecting: live === 'connecting',
      gridColumn: place.gridColumn,
      gridRow: place.gridRow,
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
    if (!this.controller || this.controller.state.layoutEdit || !tempAdjustable(item)) return
    this.controller.setSelectedIndex(index)
    this.controller.enterDetail(item.entityId, 'temp')
    this.controller.startTempEdit()
  }

  /** Mouse wheel over the gauge steps the temperature (same debounced send). */
  private onTempWheel(e: WheelEvent, index: number, item: HaEntity): void {
    if (
      !this.controller ||
      this.controller.state.layoutEdit ||
      !tempAdjustable(item) ||
      e.deltaY === 0
    )
      return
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
    const layoutItem = this.controller?.state.layout.items[item.entityId]
    const plan = planCardContent(item, layoutItem)
    const switchable = SWITCH_DOMAINS.has(item.domain) && plan.showSwitch
    const confirming = this.pendingOn(item.entityId)
    const details = plan.showPrimaryReading
      ? [...(plan.primaryReading ? [plan.primaryReading] : []), ...plan.secondaryReadings]
      : []
    const layoutEdit = this.controller?.state.layoutEdit === true
    const live = this.controller?.liveUi ?? 'hidden'
    const offline = live === 'disconnected' || live === 'connecting'
    const place = this.placementStyle(item)
    const split = plan.layout === 'split'
    const problemsOpen = this.controller?.state.problemsEntityId === item.entityId
    const classes = [
      'nuxy-ha-tile',
      split ? 'nuxy-ha-tile--split' : '',
      on ? 'nuxy-ha-tile--on' : '',
      active ? 'nuxy-ha-tile--active' : '',
      details.length > 0 ? 'nuxy-ha-tile--rich' : '',
      offline ? 'nuxy-ha-tile--dimmed' : '',
      item.domain === 'media_player' ? 'nuxy-ha-tile--media' : '',
      item.domain === 'climate' ? 'nuxy-ha-tile--climate-compact' : '',
      problemsOpen ? 'nuxy-ha-tile--problems-open' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const placeStyle =
      place.gridColumn && place.gridRow
        ? `grid-column:${place.gridColumn};grid-row:${place.gridRow}`
        : nothing
    const linkChip =
      live === 'disconnected' || live === 'connecting'
        ? html`<span
            class="nuxy-ha-link-chip ${switchable ? '' : 'nuxy-ha-link-chip--compact'} ${live ===
            'connecting'
              ? 'nuxy-ha-link-chip--busy'
              : ''}"
            role="status"
            aria-label=${live === 'connecting'
              ? t('connection.reconnecting')
              : t('connection.disconnected')}
          >
            <span aria-hidden="true">⌁</span>
            ${switchable
              ? html`<span
                  >${live === 'connecting'
                    ? t('connection.reconnecting')
                    : t('connection.disconnected')}</span
                >`
              : nothing}
            ${live === 'connecting' ? busy('nuxy-ha-busy--badge') : nothing}
          </span>`
        : nothing

    const caps = item.domain === 'light' ? lightCapabilities(item) : null
    const bright = caps?.brightness ? brightnessPct(item) : null
    const coverPct = item.domain === 'cover' ? coverPosition(item) : null
    const tileEdit = this.controller?.state.tileEdit
    const colorOpen = active && tileEdit === 'color'
    const spark =
      plan.showSparkline && !pending
        ? (() => {
            const sparkId =
              item.domain === 'sensor'
                ? item.entityId
                : (item.related?.[0]?.entityId ?? item.entityId)
            const values = this.controller?.state.history[sparkId]
            if (!values?.length) return nothing
            return html`<nuxy-sparkline
              class="nuxy-ha-tile__spark ${split ? 'nuxy-ha-tile__spark--side' : ''}"
              .values=${values}
              label=${item.name}
            ></nuxy-sparkline>`
          })()
        : nothing

    const showProblemBadge = !layoutEdit && (item.problems?.length ?? 0) > 0
    const problemBadge = showProblemBadge
      ? renderProblemBadge(item.problems, {
          open: problemsOpen,
          className: 'nuxy-ha-problem--inline',
          onToggle: () => this.controller?.toggleProblems(item.entityId),
        })
      : nothing
    const headAction = offline
      ? linkChip
      : switchable
        ? html`<span class="nuxy-ha-climate__track" aria-hidden="true">
            <span class="nuxy-ha-climate__thumb">${confirming ? busy() : nothing}</span>
          </span>`
        : nothing
    const headActions =
      showProblemBadge || offline || switchable
        ? html`<div class="nuxy-ha-tile__head-actions">${problemBadge}${headAction}</div>`
        : nothing
    const problemsOverlay =
      problemsOpen && this.controller
        ? html`<div class="nuxy-ha-tile__problem-layer" @click=${(e: Event) => e.stopPropagation()}>
            ${renderProblemPopover(item, {
              t,
              focusedIndex: this.controller.state.problemsFocusIndex,
              className: 'nuxy-ha-problem-pop--tile',
              onAcknowledge: () => void this.controller?.acknowledgeFocusedProblem(),
              onAction: () => void this.controller?.resetFilter(),
            })}
          </div>`
        : nothing

    const main = html`
      <div class="nuxy-ha-tile__main">
        <div class="nuxy-ha-tile__head">
          <div class="nuxy-ha-tile__domain">${item.domain}</div>
          ${headActions}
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
                      ? bright != null
                        ? `${t('climate.on')} · ${bright}%`
                        : t('climate.on')
                      : t('climate.off')}</span
                >`
              : item.domain === 'scene' || item.domain === 'script'
                ? item.domain === 'script' && item.state === 'on'
                  ? html`${busy()}<span class="nuxy-ha-pending-label"
                        >${t('pending.sending')}</span
                      >`
                  : item.name
                : confirming
                  ? html`${busy()}<span class="nuxy-ha-pending-label"
                        >${formatEntityMeta(item)}</span
                      >`
                  : formatEntityMeta(item)}
        </div>
        ${details.length > 0 && !pending
          ? html`<div class="nuxy-ha-tile__metrics">
              ${details.map(
                (row) => html`
                  <div class="nuxy-ha-tile__metric">
                    <span class="nuxy-ha-tile__metric-name">${row.name}</span>
                    <span class="nuxy-ha-tile__metric-value">${row.display}</span>
                  </div>
                `
              )}
            </div>`
          : nothing}
        ${split ? nothing : spark}
      </div>
    `

    return html`
      <button
        type="button"
        data-entity-id=${item.entityId}
        data-nav-tile=${String(index)}
        ${ref(this.trackNav)}
        class=${classes}
        style=${placeStyle}
        title=${item.name}
        role=${switchable && !offline ? 'switch' : nothing}
        aria-checked=${switchable && !offline ? (on ? 'true' : 'false') : nothing}
        aria-busy=${confirming ? 'true' : 'false'}
        aria-disabled=${offline ? 'true' : nothing}
        @click=${() => this.onTileClick(index)}
      >
        ${problemsOverlay} ${main} ${split ? spark : nothing}
        ${bright != null && on
          ? html`<div class="nuxy-ha-tile__fill" style="width:${bright}%" aria-hidden="true"></div>`
          : nothing}
        ${coverPct != null
          ? html`<div
              class="nuxy-ha-tile__fill nuxy-ha-tile__fill--cover"
              style="height:${coverPct}%"
              aria-hidden="true"
            ></div>`
          : nothing}
        ${colorOpen
          ? html`<div class="nuxy-ha-tile__color-pop" @click=${(e: Event) => e.stopPropagation()}>
              ${COLOR_PRESETS.map((p, i) => {
                const [h, s] = p.hs
                const bg =
                  p.id === 'white'
                    ? '#f5f5f5'
                    : `hsl(${h} ${s}% ${p.id === 'yellow' ? '55%' : '45%'})`
                return html`<span
                  class="nuxy-ha-tile__swatch ${i === this.controller?.state.colorPresetIndex
                    ? 'nuxy-ha-tile__swatch--active'
                    : ''}"
                  style="background:${bg}"
                  title=${t(p.labelKey)}
                ></span>`
              })}
            </div>`
          : nothing}
      </button>
    `
  }
}
