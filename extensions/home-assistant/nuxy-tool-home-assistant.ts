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
import { connectionErrorView } from './utils/connection-error.ts'
import { climateStringList, formatEntityMeta, primaryAction } from './utils/domains.ts'
import { splitFanModes, type ClimateControl } from './utils/climate-controls.ts'
import { climateMetricWarnings, formatClimateWarningsLine } from './utils/related.ts'
import type { HaEntity, HaRelatedMetric } from './types.ts'

const TAG = 'nuxy-tool-home-assistant'

function isEntityOn(entity: HaEntity): boolean {
  const s = entity.state.toLowerCase()
  if (entity.domain === 'lock') return s === 'locked'
  if (entity.domain === 'cover') return s === 'open' || s === 'opening'
  if (entity.domain === 'climate') return s !== 'off'
  return s === 'on' || s === 'home' || s === 'heat' || s === 'cool' || s === 'fan_only'
}

function climateMode(entity: HaEntity): string {
  return entity.state.toLowerCase()
}

function climateTemps(entity: HaEntity): {
  current: number | null
  target: number | null
  unit: string
  min: number
  max: number
} {
  const current = entity.attributes.current_temperature
  const target = entity.attributes.temperature
  const unitAttr = entity.attributes.temperature_unit
  const unit =
    typeof unitAttr === 'string' && unitAttr ? unitAttr : entity.unit ? entity.unit : '°C'
  const min = typeof entity.attributes.min_temp === 'number' ? entity.attributes.min_temp : 16
  const max = typeof entity.attributes.max_temp === 'number' ? entity.attributes.max_temp : 30
  return {
    current: typeof current === 'number' ? current : null,
    target: typeof target === 'number' ? target : null,
    unit,
    min,
    max,
  }
}

function climateGaugeColor(mode: string): string {
  switch (mode) {
    case 'heat':
      return 'var(--syntax-orange)'
    case 'cool':
    case 'dry':
      return 'var(--syntax-operator)'
    case 'fan_only':
    case 'auto':
      return 'var(--syntax-green)'
    default:
      return 'var(--control-accent)'
  }
}

function formatTargetParts(temp: number): { whole: string; frac: string | null } {
  const rounded = Math.round(temp * 10) / 10
  const [whole, frac] = String(rounded).split('.')
  return { whole: whole ?? String(rounded), frac: frac ? `.${frac}` : null }
}

@customElement(TAG)
export class NuxyToolHomeAssistantElement extends LitElement implements NuxyToolElement {
  static styles = css`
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
      grid-template-columns: repeat(3, minmax(0, 1fr));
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
        border-color var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-ha-tile:hover {
      background: rgba(255, 255, 255, 0.01);
      border-color: var(--control-accent);
    }

    .nuxy-ha-tile--on {
      background: color-mix(in srgb, var(--control-accent) 12%, transparent);
      border-color: color-mix(in srgb, var(--control-accent) 25%, transparent);
    }

    .nuxy-ha-tile--on:hover {
      background: color-mix(in srgb, var(--control-accent) 16%, transparent);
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

    /* —— Climate card: spans full grid width —— */
    .nuxy-ha-climate {
      grid-column: 1 / -1;
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      width: 100%;
      min-height: 0;
      padding: var(--space-4) var(--space-5);
      box-sizing: border-box;
      margin: 0;
      border-radius: var(--radius-xl);
      border: 1px solid var(--syntax-comment);
      background: color-mix(in srgb, var(--fg-primary, #fff) 3%, transparent);
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        background var(--motion-duration-normal) var(--motion-ease-standard),
        border-color var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-ha-climate:hover {
      background: color-mix(in srgb, var(--fg-primary, #fff) 5%, transparent);
    }

    .nuxy-ha-climate--selected {
      border-color: color-mix(in srgb, var(--control-accent) 40%, transparent);
    }

    .nuxy-ha-climate--focused {
      border-color: var(--control-accent);
      box-shadow: 0 0 0 1px var(--control-accent);
    }

    .nuxy-ha-climate--off {
      opacity: 0.72;
    }

    .nuxy-ha-climate__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-2);
    }

    .nuxy-ha-climate__name {
      font-size: var(--font-md);
      font-weight: 600;
      color: var(--syntax-variable);
      line-height: 1.25;
    }

    .nuxy-ha-climate__header-actions {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      flex-shrink: 0;
    }

    .nuxy-ha-climate__mode {
      font-size: var(--font-xs);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 2px var(--space-3);
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
      color: var(--text-secondary);
      background: var(--surface-overlay, rgba(255, 255, 255, 0.06));
    }

    .nuxy-ha-climate__power {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      transition:
        color var(--motion-duration-normal) var(--motion-ease-standard),
        border-color var(--motion-duration-normal) var(--motion-ease-standard),
        background var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-ha-climate__power:hover {
      color: var(--text-primary);
      border-color: var(--border-default, rgba(255, 255, 255, 0.2));
    }

    .nuxy-ha-climate__power--on {
      color: var(--control-accent);
      border-color: color-mix(in srgb, var(--control-accent) 45%, transparent);
      background: color-mix(in srgb, var(--control-accent) 12%, transparent);
    }

    .nuxy-ha-climate__power--focus {
      box-shadow: 0 0 0 1px var(--control-accent);
    }

    .nuxy-ha-climate__body {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: var(--space-4) var(--space-5);
      align-items: start;
      width: 100%;
      min-width: 0;
    }

    .nuxy-ha-climate__gauge-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-1);
      min-width: 0;
      position: sticky;
      top: 0;
    }

    .nuxy-ha-climate__controls-col {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      min-width: 0;
      padding-top: 2px;
    }

    .nuxy-ha-climate__current {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      order: 1;
    }

    .nuxy-ha-climate__current-value {
      font-size: var(--font-lg, 16px);
      font-weight: 650;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
    }

    .nuxy-ha-climate__label {
      font-size: 10px;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .nuxy-ha-climate__gauge-center {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      line-height: 1;
    }

    .nuxy-ha-climate__gauge-mode {
      font-size: var(--font-sm);
      font-weight: 500;
      color: var(--text-muted);
      text-transform: capitalize;
    }

    .nuxy-ha-climate__gauge-target {
      display: flex;
      align-items: flex-start;
      font-weight: 500;
      color: var(--syntax-variable);
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.03em;
      line-height: 1;
    }

    .nuxy-ha-climate__gauge-target-whole {
      font-size: var(--font-3xl);
    }

    .nuxy-ha-climate__gauge-target-frac {
      font-size: var(--font-lg);
      margin-top: 4px;
      color: var(--text-secondary);
    }

    .nuxy-ha-climate__gauge-unit {
      font-size: var(--font-sm);
      margin-top: 6px;
      margin-left: 2px;
      color: var(--text-muted);
    }

    .nuxy-ha-climate__step,
    .nuxy-ha-climate__chip,
    .nuxy-ha-climate__mode-btn,
    .nuxy-ha-climate__fan-bar,
    .nuxy-ha-climate__fan-extra {
      appearance: none;
      margin: 0;
      border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
      background: transparent;
      color: var(--text-secondary);
      font: inherit;
      font-size: var(--font-xs);
      font-family: inherit;
      line-height: 1.4;
      cursor: pointer;
      transition:
        color var(--motion-duration-normal) var(--motion-ease-standard),
        border-color var(--motion-duration-normal) var(--motion-ease-standard),
        background var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-ha-climate__step {
      width: 32px;
      height: 32px;
      border-radius: var(--radius-sm);
      font-size: var(--font-lg);
      font-weight: 500;
      line-height: 1;
      padding: 0;
      color: var(--text-primary);
    }

    .nuxy-ha-climate__step:hover,
    .nuxy-ha-climate__chip:hover,
    .nuxy-ha-climate__mode-btn:hover,
    .nuxy-ha-climate__fan-extra:hover {
      color: var(--text-primary);
      border-color: var(--border-default, rgba(255, 255, 255, 0.2));
      background: var(--surface-overlay, rgba(255, 255, 255, 0.06));
    }

    .nuxy-ha-climate__step--focus,
    .nuxy-ha-climate__chip--focus,
    .nuxy-ha-climate__fan-bar--focus,
    .nuxy-ha-climate__fan-extra--focus {
      box-shadow: 0 0 0 1px var(--control-accent);
    }

    .nuxy-ha-climate__chip,
    .nuxy-ha-climate__mode-btn,
    .nuxy-ha-climate__fan-extra {
      padding: 3px var(--space-2);
      border-radius: var(--radius-sm);
      text-transform: capitalize;
    }

    .nuxy-ha-climate__chip--on,
    .nuxy-ha-climate__mode-btn--on,
    .nuxy-ha-climate__fan-extra--on {
      color: var(--text-primary);
      background: var(--surface-overlay, rgba(255, 255, 255, 0.08));
      border-color: var(--border-default, rgba(255, 255, 255, 0.2));
    }

    .nuxy-ha-climate__mode-btn--cool.nuxy-ha-climate__mode-btn--on {
      color: var(--syntax-operator);
      background: color-mix(in srgb, var(--syntax-operator) 14%, transparent);
      border-color: color-mix(in srgb, var(--syntax-operator) 35%, transparent);
    }

    .nuxy-ha-climate__mode-btn--heat.nuxy-ha-climate__mode-btn--on {
      color: var(--syntax-orange);
      background: color-mix(in srgb, var(--syntax-orange) 14%, transparent);
      border-color: color-mix(in srgb, var(--syntax-orange) 35%, transparent);
    }

    .nuxy-ha-climate__fan {
      display: flex;
      align-items: flex-end;
      gap: var(--space-2);
      flex-wrap: wrap;
    }

    .nuxy-ha-climate__fan-levels {
      display: flex;
      align-items: flex-end;
      gap: var(--space-1);
      height: 28px;
    }

    .nuxy-ha-climate__fan-bar {
      width: 10px;
      padding: 0;
      border-radius: var(--radius-xs);
      align-self: flex-end;
      background: color-mix(in srgb, var(--text-primary) 14%, transparent);
    }

    .nuxy-ha-climate__fan-bar:hover {
      background: color-mix(in srgb, var(--text-primary) 24%, transparent);
      border-color: var(--border-default, rgba(255, 255, 255, 0.2));
    }

    .nuxy-ha-climate__fan-bar--on {
      background: color-mix(in srgb, var(--control-accent) 70%, transparent);
      border-color: color-mix(in srgb, var(--control-accent) 45%, transparent);
    }

    .nuxy-ha-climate__fan-extra {
      align-self: center;
    }

    .nuxy-ha-climate__section {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .nuxy-ha-climate__section-title {
      font-size: 10px;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .nuxy-ha-climate__chips {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1);
    }

    .nuxy-ha-climate__metrics {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: var(--space-3);
      row-gap: 0;
      width: 100%;
      min-width: 0;
    }

    .nuxy-ha-climate__metric {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
      padding: 4px 0;
      border-bottom: 1px solid color-mix(in srgb, var(--text-primary) 6%, transparent);
    }

    .nuxy-ha-climate__metric-name {
      font-size: 10px;
      color: var(--text-secondary);
      line-height: 1.2;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .nuxy-ha-climate__metric-value {
      font-size: var(--font-sm);
      font-weight: 600;
      color: var(--syntax-variable);
      font-variant-numeric: tabular-nums;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .nuxy-ha-climate__warn {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 0;
      padding: 4px 0 2px;
      color: var(--syntax-orange);
      font-size: var(--font-xs);
      line-height: 1.35;
    }

    .nuxy-ha-climate__warn-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--text-secondary);
    }
  `

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: HomeAssistantController | null = null
  private _query = ''
  private _resizeObserver: ResizeObserver | null = null
  private _gridEl: HTMLElement | null = null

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
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this._resizeObserver?.disconnect()
    this._resizeObserver = null
    this._gridEl = null
    this.controller?.disconnect()
    this.controller = null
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

    if (loading && entities.length === 0) {
      return html`
        <div class="nuxy-ha-panel nuxy-ha-panel--centered">
          <nuxy-empty-state
            message=${t('loading.message')}
            hint=${t('loading.hint')}
          ></nuxy-empty-state>
        </div>
      `
    }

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
        <div class="nuxy-ha-grid" ${ref(this.onGridRef)}>
          ${items.map((item, idx) =>
            item.domain === 'climate'
              ? this.renderClimateCard(
                  item,
                  idx,
                  idx === selectedIndex,
                  detailEntityId === item.entityId,
                  t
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

  private renderClimateCard(
    item: HaEntity,
    index: number,
    selected: boolean,
    focused: boolean,
    t: (key: string) => string
  ): TemplateResult {
    const mode = climateMode(item)
    const { current, target, unit, min, max } = climateTemps(item)
    const hvacModes = climateStringList(item.attributes, 'hvac_modes')
    const fanModes = climateStringList(item.attributes, 'fan_modes')
    const { levels: fanLevels, extras: fanExtras } = splitFanModes(fanModes)
    const presetModes = climateStringList(item.attributes, 'preset_modes')
    const fan = typeof item.attributes.fan_mode === 'string' ? item.attributes.fan_mode : ''
    const preset =
      typeof item.attributes.preset_mode === 'string' ? item.attributes.preset_mode : ''
    const pending = this.controller?.state.pendingEntityId === item.entityId
    const isOff = mode === 'off'
    const gaugeValue = target ?? min
    const targetParts = target != null ? formatTargetParts(target) : null
    const activeFanLevel = fanLevels.findIndex((m) => m === fan)
    const classes = [
      'nuxy-ha-climate',
      `nuxy-ha-climate--${mode || 'off'}`,
      selected && !focused ? 'nuxy-ha-climate--selected' : '',
      focused ? 'nuxy-ha-climate--focused' : '',
    ]
      .filter(Boolean)
      .join(' ')

    const cooler: ClimateControl = { id: 'cooler', kind: 'cooler' }
    const warmer: ClimateControl = { id: 'warmer', kind: 'warmer' }
    const power: ClimateControl = { id: 'power', kind: 'power' }

    return html`
      <div
        class=${classes}
        role="group"
        aria-label=${item.name}
        @click=${(e: Event) => {
          if ((e.target as HTMLElement).closest('button')) return
          this.onClimateCardClick(index)
        }}
      >
        <div class="nuxy-ha-climate__header">
          <div class="nuxy-ha-climate__name">${item.name}</div>
          <div class="nuxy-ha-climate__header-actions">
            <div class="nuxy-ha-climate__mode">${mode}</div>
            <button
              type="button"
              class="nuxy-ha-climate__power ${!isOff
                ? 'nuxy-ha-climate__power--on'
                : ''} ${this.controlFocused(power.id, focused)
                ? 'nuxy-ha-climate__power--focus'
                : ''}"
              title=${isOff ? t('climate.on') : t('climate.off')}
              aria-label=${isOff ? t('climate.on') : t('climate.off')}
              aria-pressed=${!isOff ? 'true' : 'false'}
              @click=${() => this.onClimateControlClick(item, power)}
            >
              <nuxy-icon name="power" size="14" opacity="1"></nuxy-icon>
            </button>
          </div>
        </div>

        <div class="nuxy-ha-climate__body">
          <div class="nuxy-ha-climate__gauge-col">
            <nuxy-gauge
              .value=${gaugeValue}
              .min=${min}
              .max=${max}
              .secondary=${current}
              size="168"
              stroke-width="12"
              color=${climateGaugeColor(mode)}
              label=${t('climate.target')}
            >
              <div class="nuxy-ha-climate__gauge-center">
                <div class="nuxy-ha-climate__gauge-mode">${mode.replace(/_/g, ' ')}</div>
                ${pending
                  ? html`<nuxy-shimmer-text
                      size="sm"
                      text=${t('pending.updating')}
                    ></nuxy-shimmer-text>`
                  : targetParts
                    ? html`<div class="nuxy-ha-climate__gauge-target">
                        <span class="nuxy-ha-climate__gauge-target-whole"
                          >${targetParts.whole}</span
                        >
                        ${targetParts.frac
                          ? html`<span class="nuxy-ha-climate__gauge-target-frac"
                              >${targetParts.frac}</span
                            >`
                          : nothing}
                        <span class="nuxy-ha-climate__gauge-unit">${unit}</span>
                      </div>`
                    : html`<div class="nuxy-ha-climate__gauge-target-whole">—</div>`}
              </div>
              <div slot="actions">
                <button
                  type="button"
                  class="nuxy-ha-climate__step ${this.controlFocused(cooler.id, focused)
                    ? 'nuxy-ha-climate__step--focus'
                    : ''}"
                  title=${t('climate.cold')}
                  aria-label=${t('climate.cold')}
                  @click=${() => this.onClimateControlClick(item, cooler)}
                >
                  −
                </button>
                <button
                  type="button"
                  class="nuxy-ha-climate__step ${this.controlFocused(warmer.id, focused)
                    ? 'nuxy-ha-climate__step--focus'
                    : ''}"
                  title=${t('climate.hot')}
                  aria-label=${t('climate.hot')}
                  @click=${() => this.onClimateControlClick(item, warmer)}
                >
                  +
                </button>
              </div>
            </nuxy-gauge>
            <div class="nuxy-ha-climate__current">
              <div class="nuxy-ha-climate__label">${t('climate.room')}</div>
              <div class="nuxy-ha-climate__current-value">
                ${current != null ? `${current} ${unit}` : '—'}
              </div>
            </div>
          </div>

          <div class="nuxy-ha-climate__controls-col">
            ${fanLevels.length || fanExtras.length
              ? html`
                  <div class="nuxy-ha-climate__section">
                    <div class="nuxy-ha-climate__section-title">${t('climate.fan')}</div>
                    <div class="nuxy-ha-climate__fan">
                      ${fanLevels.length
                        ? html`<div class="nuxy-ha-climate__fan-levels">
                            ${fanLevels.map((m, i) => {
                              const control: ClimateControl = {
                                id: `fan:${m}`,
                                kind: 'fan',
                                mode: m,
                              }
                              const lit = activeFanLevel >= 0 && i <= activeFanLevel
                              const height = `${Math.round(36 + (i / Math.max(1, fanLevels.length - 1)) * 64)}%`
                              return html`
                                <button
                                  type="button"
                                  class="nuxy-ha-climate__fan-bar ${lit
                                    ? 'nuxy-ha-climate__fan-bar--on'
                                    : ''} ${this.controlFocused(control.id, focused)
                                    ? 'nuxy-ha-climate__fan-bar--focus'
                                    : ''}"
                                  style="height:${height}"
                                  title=${m.replace(/_/g, ' ')}
                                  aria-label=${`${t('climate.fan')} ${m.replace(/_/g, ' ')}`}
                                  aria-pressed=${m === fan ? 'true' : 'false'}
                                  @click=${() => this.onClimateControlClick(item, control)}
                                ></button>
                              `
                            })}
                          </div>`
                        : nothing}
                      ${fanExtras.map((m) => {
                        const control: ClimateControl = { id: `fan:${m}`, kind: 'fan', mode: m }
                        const label =
                          m.toLowerCase() === 'auto' ? t('climate.fanAuto') : m.replace(/_/g, ' ')
                        return html`
                          <button
                            type="button"
                            class="nuxy-ha-climate__fan-extra ${m === fan
                              ? 'nuxy-ha-climate__fan-extra--on'
                              : ''} ${this.controlFocused(control.id, focused)
                              ? 'nuxy-ha-climate__fan-extra--focus'
                              : ''}"
                            @click=${() => this.onClimateControlClick(item, control)}
                          >
                            ${label}
                          </button>
                        `
                      })}
                    </div>
                  </div>
                `
              : nothing}
            ${hvacModes.length
              ? html`
                  <div class="nuxy-ha-climate__section">
                    <div class="nuxy-ha-climate__section-title">${t('climate.mode')}</div>
                    <div class="nuxy-ha-climate__chips">
                      ${hvacModes.map((m) => {
                        const control: ClimateControl = { id: `hvac:${m}`, kind: 'hvac', mode: m }
                        const tone =
                          m === 'heat' || m === 'cool' ? `nuxy-ha-climate__mode-btn--${m}` : ''
                        const on = m === mode
                        return html`
                          <button
                            type="button"
                            class="nuxy-ha-climate__mode-btn ${tone} ${on
                              ? 'nuxy-ha-climate__mode-btn--on nuxy-ha-climate__chip--on'
                              : ''} ${this.controlFocused(control.id, focused)
                              ? 'nuxy-ha-climate__chip--focus'
                              : ''}"
                            @click=${() => this.onClimateControlClick(item, control)}
                          >
                            ${m === 'heat'
                              ? t('climate.hot')
                              : m === 'cool'
                                ? t('climate.cold')
                                : m.replace(/_/g, ' ')}
                          </button>
                        `
                      })}
                    </div>
                  </div>
                `
              : nothing}
            ${presetModes.length
              ? html`
                  <div class="nuxy-ha-climate__section">
                    <div class="nuxy-ha-climate__section-title">${t('climate.preset')}</div>
                    <div class="nuxy-ha-climate__chips">
                      ${presetModes.map((m) => {
                        const control: ClimateControl = {
                          id: `preset:${m}`,
                          kind: 'preset',
                          mode: m,
                        }
                        return html`
                          <button
                            type="button"
                            class="nuxy-ha-climate__chip ${m === preset
                              ? 'nuxy-ha-climate__chip--on'
                              : ''} ${this.controlFocused(control.id, focused)
                              ? 'nuxy-ha-climate__chip--focus'
                              : ''}"
                            @click=${() => this.onClimateControlClick(item, control)}
                          >
                            ${m.replace(/_/g, ' ')}
                          </button>
                        `
                      })}
                    </div>
                  </div>
                `
              : nothing}
            ${this.renderClimateMetrics(item.related ?? [], t)}
          </div>
        </div>
      </div>
    `
  }

  private renderClimateMetrics(
    metrics: HaRelatedMetric[],
    t: (key: string) => string
  ): TemplateResult | typeof nothing {
    if (metrics.length === 0) return nothing
    const expanded = this.controller?.state.showClimateSensors ?? false
    if (expanded) {
      return html`
        <div class="nuxy-ha-climate__section">
          <div class="nuxy-ha-climate__section-title">${t('climate.metrics')}</div>
          <div class="nuxy-ha-climate__metrics">
            ${metrics.map(
              (m) => html`
                <div class="nuxy-ha-climate__metric" title=${m.name}>
                  <div class="nuxy-ha-climate__metric-name">${m.name}</div>
                  <div class="nuxy-ha-climate__metric-value">${m.display}</div>
                </div>
              `
            )}
          </div>
        </div>
      `
    }

    const warnings = climateMetricWarnings(metrics)
    if (warnings.length === 0) return nothing
    const line = formatClimateWarningsLine(warnings)
    return html`
      <div class="nuxy-ha-climate__warn" title=${line} role="status">
        <nuxy-icon
          name="alert-circle"
          size="14"
          opacity="1"
          color="var(--syntax-orange)"
        ></nuxy-icon>
        <span class="nuxy-ha-climate__warn-text">${line}</span>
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
        class=${classes}
        title=${item.name}
        @click=${() => this.onTileClick(index)}
      >
        <div class="nuxy-ha-tile__domain">${item.domain}</div>
        <div class="nuxy-ha-tile__name">${item.name}</div>
        <div class="nuxy-ha-tile__state">
          ${pending
            ? html`<nuxy-shimmer-text size="xs" text=${t('pending.updating')}></nuxy-shimmer-text>`
            : formatEntityMeta(item)}
        </div>
      </button>
    `
  }
}
