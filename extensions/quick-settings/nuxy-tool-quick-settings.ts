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
import { volumePercent } from './utils/wpctl.ts'
import { TOGGLE_ICONS, SECTION_ICONS } from './utils/icons.ts'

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

    const rows = c.rows
    const missing = snapshot?.missing.length
      ? html`<nuxy-alert variant="warning"
          >${t('missing.title', { list: c.missingPackages.join(', ') })}</nuxy-alert
        >`
      : nothing

    if (rows.length === 0) {
      const empty = c.state.query.trim() ? t('empty.noMatching') : t('empty.nothing')
      return html`${missing}<nuxy-empty-state message=${empty}></nuxy-empty-state>`
    }

    return html`
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${missing}${this.renderList(rows)}</div>
        <div slot="right">${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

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
          return html`${header}${this.renderRow(row, idx === selectedIndex, idx)}`
        })}
      </nuxy-list>
    `
  }

  private renderRow(row: Row, active: boolean, idx: number): TemplateResult {
    const c = this.controller!
    const busy = c.state.busy === row.key
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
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
          ${this.metaFor(row)}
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
        >${lock} ${t('item.signal', { signal: row.network.signal })}</nuxy-list-item-meta
      >`
    }
    return nothing
  }

  // ── Right panel ─────────────────────────────────────────────────────────────

  private renderRight(): TemplateResult {
    const c = this.controller!
    const row = c.selectedRow
    if (!row) return html`<nuxy-empty-state message=${c.t.t('detail.select')}></nuxy-empty-state>`
    if (row.kind === 'wifi' && c.state.form?.ssid === row.network.ssid) return this.renderForm()
    return html`
      <nuxy-card-body>
        <nuxy-heading size="md">${this.titleFor(row)}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${c.t.t(`sections.${row.section}`)}</nuxy-text>
      </nuxy-card-body>
      ${this.renderDetail(row)}
    `
  }

  private props(rows: Array<{ label: string; value: string }>): TemplateResult {
    return html`<nuxy-card-body
      ><nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel
    ></nuxy-card-body>`
  }

  private renderDetail(row: Row): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const yesNo = (v: boolean): string => t(v ? 'detail.yes' : 'detail.no')
    switch (row.kind) {
      case 'toggle':
        return html`<nuxy-card-body
          ><nuxy-text size="sm"
            >${t('detail.toggleHint', {
              state: t(row.toggle.on ? 'state.off' : 'state.on'),
            })}</nuxy-text
          ></nuxy-card-body
        >`
      case 'power':
        return row.profile.degraded
          ? html`<nuxy-card-body
              ><nuxy-alert variant="warning"
                >${t('detail.degraded', { reason: row.profile.degraded })}</nuxy-alert
              ></nuxy-card-body
            >`
          : this.props([
              {
                label: t('detail.status'),
                value: row.profile.active ? t('item.active') : '—',
              },
            ])
      case 'audio': {
        const percent = volumePercent(row.device)
        return html`
          <nuxy-card-body>
            <nuxy-slider
              min="0"
              max="150"
              step="1"
              show-value
              value=${percent}
              @nuxy-slider-change=${(e: CustomEvent<{ value: number }>) =>
                c.setVolume(row.device.id, e.detail.value)}
            ></nuxy-slider>
          </nuxy-card-body>
          ${this.props([
            { label: t('detail.device'), value: row.device.name },
            { label: t('detail.volume'), value: `${percent}%` },
            { label: t('item.muted'), value: yesNo(row.device.muted) },
            { label: t('item.default'), value: yesNo(row.device.isDefault) },
          ])}
        `
      }
      case 'bluetooth':
        return this.props([
          { label: t('detail.mac'), value: row.device.mac },
          {
            label: t('detail.status'),
            value: row.device.connected ? t('item.connected') : t('detail.notConnected'),
          },
          {
            label: t('detail.battery'),
            value: row.device.battery !== null ? `${row.device.battery}%` : '—',
          },
          { label: t('detail.trusted'), value: yesNo(row.device.trusted) },
        ])
      case 'wifi':
        return this.renderWifiDetail(row)
    }
  }

  private renderWifiDetail(row: Extract<Row, { kind: 'wifi' }>): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const n = row.network
    const props = [
      { label: t('detail.signal'), value: `${n.signal}%` },
      { label: t('detail.security'), value: n.security || t('detail.open') },
      { label: t('detail.frequency'), value: n.frequency ? `${n.frequency} MHz` : '—' },
      { label: t('detail.channel'), value: n.channel !== null ? String(n.channel) : '—' },
      {
        label: t('detail.status'),
        value: n.inUse ? t('item.connected') : n.known ? t('item.saved') : t('detail.notConnected'),
      },
    ]
    const details = c.state.wifiDetails?.ssid === n.ssid ? c.state.wifiDetails : null
    let connection: TemplateResult | typeof nothing = nothing
    if (n.inUse) {
      if (!details?.details) {
        connection = html`<nuxy-card-body
          ><nuxy-shimmer-text size="xs" text=${t('detail.loading')}></nuxy-shimmer-text
        ></nuxy-card-body>`
      } else {
        const d = details.details
        connection = this.props([
          { label: t('detail.address'), value: d.addresses.join(', ') || '—' },
          { label: t('detail.gateway'), value: d.gateway ?? '—' },
          { label: t('detail.dns'), value: d.dns.join(', ') || '—' },
        ])
      }
    }
    return html`${this.props(props)}${connection}`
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
      <nuxy-card-body>
        <nuxy-heading size="sm">${t('form.title', { ssid: form.ssid })}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${form.security}</nuxy-text>
      </nuxy-card-body>
      <nuxy-card-body>
        <nuxy-label>${t('form.password')}</nuxy-label>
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
      </nuxy-card-body>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-quick-settings': NuxyToolQuickSettingsElement
  }
}
