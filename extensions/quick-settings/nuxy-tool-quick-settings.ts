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
import { QuickSettingsController } from './controller.ts'
import type { Row } from './utils/rows.ts'
import {
  tileRowCount,
  type Focus,
  MENU_LABELS,
  type MenuId,
  type Tile,
  type VolumeSlider,
} from './utils/dashboard.ts'
import type { ToggleId } from './types.ts'
import { shortDeviceName, volumePercent } from './utils/wpctl.ts'
import { TOGGLE_ICONS, SECTION_ICONS } from './utils/icons.ts'

const MENU_ICONS: Record<MenuId, string> = {
  wifi: TOGGLE_ICONS.wifi,
  vpn: SECTION_ICONS.vpn,
  bluetooth: TOGGLE_ICONS.bluetooth,
  power: SECTION_ICONS.power,
  output: SECTION_ICONS.output,
  input: SECTION_ICONS.input,
}

/** Light-DOM layout for the dashboard (tile colors live in `<nuxy-tile>`). */
const STYLE = html`<style>
  nuxy-tool-quick-settings .qs-dash,
  nuxy-tool-quick-settings .qs-sliders {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  nuxy-tool-quick-settings .qs-dash {
    padding: var(--space-2) var(--space-3);
  }
  nuxy-tool-quick-settings .qs-tiles {
    display: grid;
    gap: var(--space-2);
  }
  nuxy-tool-quick-settings .qs-volume {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
  }
  nuxy-tool-quick-settings .qs-volume nuxy-slider {
    flex: 1;
    min-width: 0;
  }
  nuxy-tool-quick-settings .qs-volume__pct {
    flex-shrink: 0;
    min-width: 4ch;
    text-align: end;
    font-size: var(--font-sm);
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
  }
  nuxy-tool-quick-settings .qs-volume__name {
    font-size: var(--font-sm);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  nuxy-tool-quick-settings .qs-menu-empty {
    padding: var(--space-2) var(--space-3);
  }
  nuxy-tool-quick-settings .qs-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-2);
  }
</style>`

/** The ui-default `nuxy-input` exposes its inner `<input>`. */
interface NuxyInputLike extends HTMLElement {
  nativeInput: HTMLInputElement | null
}

@customElement('nuxy-tool-quick-settings')
export class NuxyToolQuickSettingsElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: QuickSettingsController | null = null
  private _query = ''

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
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    // The element itself scrolls: the shell's auto height (manifest windowSize)
    // reads the content height from this element's overflow.
    this.style.overflowY = 'auto'
    this.controller = new QuickSettingsController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    const { snapshot, loading, error } = c.state

    if (!snapshot) {
      if (error) return html`<nuxy-alert variant="danger">${error}</nuxy-alert>`
      if (loading || !snapshot) {
        return html`<nuxy-loading-state message=${t('empty.loading')}></nuxy-loading-state>`
      }
    }

    const missing = snapshot?.missing.length
      ? html`<nuxy-alert variant="warning"
          >${t('missing.title', { list: c.missingPackages.join(', ') })}</nuxy-alert
        >`
      : nothing

    if (c.mode === 'dashboard') {
      const { tiles, sliders } = c.dashboard
      if (tiles.length + sliders.length === 0) {
        return html`${missing}<nuxy-empty-state message=${t('empty.nothing')}></nuxy-empty-state>`
      }
      return html`${STYLE}
        <div>${missing}${this.renderDashboard()}</div>`
    }

    const rows = c.rows
    if (rows.length === 0) {
      return html`${missing}<nuxy-empty-state message=${t('empty.noMatching')}></nuxy-empty-state>`
    }
    return html`${STYLE}
      <div>${missing}${this.renderList(rows)}</div>`
  }

  // ── Dashboard ───────────────────────────────────────────────────────────────

  private renderDashboard(): TemplateResult {
    const c = this.controller!
    const { tiles, sliders } = c.dashboard
    const { focus, menu } = c.state
    const cols = c.dashboard.cols
    const menuRow = menu && focus.zone === 'tiles' ? Math.floor(focus.index / cols) : -1
    const rows = Array.from({ length: tileRowCount(tiles.length, cols) }, (_, r) =>
      tiles.slice(r * cols, (r + 1) * cols)
    )
    return html`
      <div class="qs-dash">
        ${rows.map(
          (row, r) => html`
            <div class="qs-tiles" style=${`grid-template-columns: repeat(${cols}, minmax(0, 1fr))`}>
              ${row.map((tile, i) => this.renderTile(tile, r * cols + i))}
            </div>
            ${r === menuRow ? this.renderMenu() : nothing}
          `
        )}
        ${sliders.length
          ? html`<div class="qs-sliders">
              ${sliders.map(
                (slider, i) =>
                  html`${this.renderSlider(slider, i)}${menu &&
                  focus.zone === 'sliders' &&
                  focus.index === i
                    ? this.renderMenu()
                    : nothing}`
              )}
            </div>`
          : nothing}
      </div>
    `
  }

  private isFocused(zone: Focus['zone'], index: number): boolean {
    const { focus } = this.controller!.state
    return focus.zone === zone && focus.index === index
  }

  private onCellClick(zone: Focus['zone'], index: number): void {
    const c = this.controller!
    const wasOrigin = c.state.menu !== null && this.isFocused(zone, index)
    c.closeMenu()
    if (wasOrigin) return
    c.setFocus({
      zone,
      index,
      col: zone === 'tiles' ? index % c.dashboard.cols : c.state.focus.col,
    })
    void c.activateFocused()
  }

  private renderTile(tile: Tile, index: number): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const focused = this.isFocused('tiles', index)
    const menuOpen = c.state.menu !== null
    let label: string
    let sublabel: string
    let icon: string
    let on: boolean
    if (tile.kind === 'power') {
      label = t('sections.power')
      sublabel = tile.active ? t(`power.${tile.active.name}`) : '—'
      icon = SECTION_ICONS.power
      on = tile.active !== null && tile.active.name !== 'balanced'
    } else if (tile.kind === 'vpn') {
      label = t('sections.vpnShort')
      icon = SECTION_ICONS.vpn
      on = tile.active.length > 0
      if (tile.active.length === 1) sublabel = tile.active[0].name
      else if (tile.active.length > 1) sublabel = t('tile.vpnCount', { count: tile.active.length })
      else sublabel = t('state.off')
    } else {
      const { id } = tile.toggle
      on = tile.toggle.on
      label = t(`toggles.${id}`)
      icon = id === 'wifi' && !on ? 'wifi-off' : TOGGLE_ICONS[id]
      sublabel = this.toggleSublabel(tile.toggle.id, on)
    }
    return html`<nuxy-tile
      icon=${icon}
      label=${label}
      sublabel=${sublabel}
      title=${label}
      ?on=${on}
      ?menu=${tile.menu !== null}
      ?expanded=${menuOpen && focused}
      ?active=${focused && !menuOpen && c.state.dashFocused}
      ?dimmed=${menuOpen && !focused}
      ?busy=${c.state.busy === tile.key || (tile.kind === 'vpn' && c.tunnelPending !== null)}
      @click=${() => this.onCellClick('tiles', index)}
    ></nuxy-tile>`
  }

  private toggleSublabel(id: ToggleId, on: boolean): string {
    const c = this.controller!
    const t = c.t.t
    if (!on) return t('state.off')
    const snap = c.state.snapshot
    if (id === 'wifi' && snap?.wifi) {
      return snap.wifi.networks.find((n) => n.inUse)?.ssid ?? t('detail.notConnected')
    }
    if (id === 'bluetooth' && snap?.bluetooth) {
      const connected = snap.bluetooth.devices.filter((d) => d.connected)
      if (connected.length === 1) return connected[0].name
      if (connected.length > 1) return t('tile.devices', { count: connected.length })
    }
    return t('state.on')
  }

  private renderSlider(slider: VolumeSlider, index: number): TemplateResult {
    const c = this.controller!
    const focused = this.isFocused('sliders', index)
    const menuOpen = c.state.menu !== null
    const percent = volumePercent(slider.device)
    return html`<nuxy-tile
      icon=${slider.device.muted ? 'volume-x' : SECTION_ICONS[slider.key]}
      title=${slider.device.name}
      ?on=${!slider.device.muted}
      menu
      ?expanded=${menuOpen && focused}
      ?active=${focused && !menuOpen && c.state.dashFocused}
      ?dimmed=${menuOpen && !focused}
      ?busy=${c.state.busy === slider.key}
      @click=${(e: Event) => {
        // Dragging the slider only focuses the row; the chevron area opens devices.
        if ((e.target as Element).closest?.('nuxy-slider')) {
          c.setFocus({ zone: 'sliders', index, col: c.state.focus.col })
          return
        }
        this.onCellClick('sliders', index)
      }}
    >
      <div class="qs-volume">
        <nuxy-slider
          min="0"
          max="150"
          step="1"
          value=${percent}
          aria-label=${slider.device.name}
          @nuxy-slider-change=${(e: CustomEvent<{ value: number }>) =>
            c.setVolume(slider.device.id, e.detail.value)}
        ></nuxy-slider>
        <span class="qs-volume__pct">${percent}%</span>
      </div>
      <div class="qs-volume__name">${shortDeviceName(slider.device.name)}</div>
    </nuxy-tile>`
  }

  private renderMenu(): TemplateResult | typeof nothing {
    const c = this.controller!
    const t = c.t.t
    const menu = c.state.menu
    if (!menu) return nothing
    const items = c.menuItems
    const scanning = c.state.scanning === menu.id
    const busy = scanning || items.some((r) => r.key === c.state.busy)
    let body: TemplateResult
    if (items.length === 0 && scanning) {
      body = html`<div class="qs-menu-empty">
        <nuxy-shimmer-text
          size="sm"
          text=${t(menu.id === 'wifi' ? 'menu.searchingWifi' : 'menu.searchingBluetooth')}
        ></nuxy-shimmer-text>
      </div>`
    } else if (items.length === 0) {
      let message = t('menu.empty')
      const off = c.radioOffMenu
      if (off === 'wifi') message = t('menu.wifiOff')
      if (off === 'bluetooth') message = t('menu.bluetoothOff')
      body = html`<div class="qs-menu-empty">
        <nuxy-text size="sm" variant="muted">${message}</nuxy-text>
      </div>`
    } else {
      body = html`<nuxy-list active-index=${menu.index}>
        ${items.map((row, idx) =>
          this.renderRow(row, idx === menu.index, () => c.setMenuIndex(idx))
        )}
      </nuxy-list>`
    }
    return html`<nuxy-tile-panel
      icon=${MENU_ICONS[menu.id]}
      label=${t(MENU_LABELS[menu.id])}
      ?busy=${busy}
      >${body}</nuxy-tile-panel
    >`
  }

  // ── Search list ─────────────────────────────────────────────────────────────

  private renderList(rows: Row[]): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { selectedIndex } = c.state
    let lastSection: string | null = null
    return html`
      <nuxy-list active-index=${selectedIndex}>
        ${rows.map((row, idx) => {
          const header =
            row.section !== lastSection
              ? html`<nuxy-section-header
                  label=${t(`sections.${row.section}`)}
                ></nuxy-section-header>`
              : nothing
          lastSection = row.section
          return html`${header}${this.renderRow(row, idx === selectedIndex, () =>
            c.setSelectedIndex(idx)
          )}`
        })}
      </nuxy-list>
    `
  }

  private renderRow(row: Row, active: boolean, onSelect: () => void): TemplateResult {
    const c = this.controller!
    const busy =
      c.state.busy === row.key ||
      (row.kind === 'vpn' && row.vpn.managedBy === 'wg-quick' && c.tunnelPending === row.vpn.name)
    const form =
      row.kind === 'wifi' && c.state.form?.ssid === row.network.ssid ? this.renderForm() : nothing
    return html`
      <nuxy-list-item ?active=${active} @click=${onSelect}>
        <nuxy-item-leading size="md"
          ><nuxy-icon name=${this.iconFor(row)}></nuxy-icon
        ></nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text
            >${busy
              ? // While switching, the title itself shimmers — no extra line, no height change.
                html`<nuxy-shimmer-text
                  size="inherit"
                  text=${this.titleFor(row)}
                ></nuxy-shimmer-text>`
              : this.titleFor(row)}
            ${this.tagsFor(row)}</nuxy-list-item-text
          >
          ${this.metaFor(row)} ${form}
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private iconFor(row: Row): string {
    switch (row.kind) {
      case 'toggle':
        return row.toggle.id === 'wifi' && !row.toggle.on ? 'wifi-off' : TOGGLE_ICONS[row.toggle.id]
      case 'audio':
        return row.device.muted ? 'volume-x' : SECTION_ICONS[row.section]
      default:
        return SECTION_ICONS[row.section]
    }
  }

  private titleFor(row: Row): string {
    const t = this.controller!.t.t
    switch (row.kind) {
      case 'toggle':
        return t(`toggles.${row.toggle.id}`)
      case 'power':
        return t(`power.${row.profile.name}`)
      case 'audio':
        return row.device.name
      case 'wifi':
        return row.network.ssid
      case 'vpn':
        return row.vpn.name
      case 'bluetooth':
        return row.device.name
    }
  }

  private tagsFor(row: Row): TemplateResult | typeof nothing {
    const t = this.controller!.t.t
    switch (row.kind) {
      case 'toggle':
        return html`<nuxy-tag variant=${row.toggle.on ? 'green' : ''}
          >${t(row.toggle.on ? 'state.on' : 'state.off')}</nuxy-tag
        >`
      case 'power':
        return html`${row.profile.active
          ? html`<nuxy-tag variant="green">${t('item.active')}</nuxy-tag>`
          : nothing}${row.profile.degraded
          ? html`<nuxy-tag variant="orange">${t('item.degraded')}</nuxy-tag>`
          : nothing}`
      case 'audio':
        return html`${row.device.isDefault
          ? html`<nuxy-tag variant="green">${t('item.default')}</nuxy-tag>`
          : nothing}${row.device.muted
          ? html`<nuxy-tag variant="orange">${t('item.muted')}</nuxy-tag>`
          : nothing}`
      case 'wifi':
        return html`${row.network.inUse
          ? html`<nuxy-tag variant="green">${t('item.connected')}</nuxy-tag>`
          : nothing}${row.network.known && !row.network.inUse
          ? html`<nuxy-tag variant="blue">${t('item.saved')}</nuxy-tag>`
          : nothing}`
      case 'vpn':
        return html`${row.vpn.active
            ? html`<nuxy-tag variant="green">${t('item.connected')}</nuxy-tag>`
            : nothing}
          <nuxy-tag
            >${row.vpn.managedBy === 'wg-quick'
              ? 'wg-quick'
              : row.vpn.type === 'wireguard'
                ? 'WireGuard'
                : 'VPN'}</nuxy-tag
          >`
      case 'bluetooth':
        return html`${row.device.connected
          ? html`<nuxy-tag variant="green">${t('item.connected')}</nuxy-tag>`
          : nothing}${row.device.battery !== null
          ? html`<nuxy-tag variant="blue"
              >${t('item.battery', { percent: row.device.battery })}</nuxy-tag
            >`
          : nothing}`
    }
  }

  private metaFor(row: Row): TemplateResult | typeof nothing {
    const t = this.controller!.t.t
    if (row.kind === 'audio' && row.device.isDefault) {
      const percent = volumePercent(row.device)
      return html`<nuxy-list-item-meta>
        <nuxy-progress-bar size="sm" value=${Math.min(percent, 100)} max="100"></nuxy-progress-bar>
        ${percent}%
      </nuxy-list-item-meta>`
    }
    if (row.kind === 'wifi') {
      const lock = row.network.security
        ? html`<nuxy-icon name="lock" size="12"></nuxy-icon>`
        : nothing
      return html`<nuxy-list-item-meta
        >${lock}
        ${t('item.signal', { signal: row.network.signal })}${this.wifiDetailsText(
          row
        )}</nuxy-list-item-meta
      >`
    }
    if (row.kind === 'vpn' && row.vpn.managedBy === 'wg-quick') {
      return html`<nuxy-list-item-meta>${t('item.wgQuick')}</nuxy-list-item-meta>`
    }
    if (row.kind === 'power' && row.profile.degraded) {
      return html`<nuxy-list-item-meta
        >${t('detail.degraded', { reason: row.profile.degraded })}</nuxy-list-item-meta
      >`
    }
    return nothing
  }

  /** IP / gateway / DNS of the connected network, once loaded for the selected row. */
  private wifiDetailsText(row: Extract<Row, { kind: 'wifi' }>): string {
    const c = this.controller!
    const t = c.t.t
    if (!row.network.inUse) return ''
    const loaded = c.state.wifiDetails
    const d = loaded?.ssid === row.network.ssid ? loaded.details : null
    if (!d) return ''
    const parts = [
      d.addresses.length ? `${t('detail.address')} ${d.addresses.join(', ')}` : '',
      d.gateway ? `${t('detail.gateway')} ${d.gateway}` : '',
      d.dns.length ? `${t('detail.dns')} ${d.dns.join(', ')}` : '',
    ].filter(Boolean)
    return parts.length ? ` · ${parts.join(' · ')}` : ''
  }

  /** Stable ref callback: focuses the password field once, when the form mounts. */
  private focusPasswordInput = (el: Element | undefined): void => {
    if (!el) return
    // nuxy-input renders its inner <input> asynchronously.
    queueMicrotask(() => (el as NuxyInputLike).nativeInput?.focus())
    setTimeout(() => (el as NuxyInputLike).nativeInput?.focus(), 0)
  }

  private renderForm(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const form = c.state.form!
    const onKeydown = (e: KeyboardEvent): void => {
      const input = (e.currentTarget as NuxyInputLike).nativeInput
      if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        const value = input?.value ?? ''
        void c.submitPassword(value).then((ok) => {
          if (ok && input) input.value = ''
        })
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (input) input.value = ''
        c.cancelForm()
      }
    }
    return html`
      <div class="qs-form" @click=${(e: Event) => e.stopPropagation()}>
        <nuxy-label>${t('form.title', { ssid: form.ssid })} · ${form.security}</nuxy-label>
        <nuxy-input
          type="password"
          autocomplete="off"
          placeholder=${t('form.placeholder')}
          aria-label=${t('form.password')}
          ?disabled=${form.connecting}
          @keydown=${onKeydown}
          ${ref(this.focusPasswordInput)}
        ></nuxy-input>
        ${form.connecting
          ? html`<nuxy-shimmer-text size="xs" text=${t('form.connecting')}></nuxy-shimmer-text>`
          : nothing}
        ${form.error ? html`<nuxy-alert variant="danger">${form.error}</nuxy-alert>` : nothing}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-quick-settings': NuxyToolQuickSettingsElement
  }
}
