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
import { AdminSessionController } from './controller.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

const RING_SIZE = 184

@customElement('nuxy-tool-admin-session')
export class NuxyToolAdminSessionElement extends LitElement implements NuxyToolElement {
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: AdminSessionController | null = null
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
    this.controller = new AdminSessionController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  protected updated(): void {
    this.detailBinding.schedule()
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const { session, error } = c.state
    const alert = error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing
    if (!session) {
      return html`${alert}<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    return html`
      ${alert}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${this.renderRing(c)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderDetails(c)}</div>
      </nuxy-two-panel>
    `
  }

  private renderRing(c: AdminSessionController): TemplateResult {
    const t = c.t.t
    const active = c.active
    const invalid = c.minutes === null
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);height:100%;padding:var(--space-4);text-align:center"
      >
        <nuxy-circular-progress
          value=${String(active ? c.percent : 0)}
          size=${String(RING_SIZE)}
          stroke-width="6"
          color=${active ? '--syntax-orange' : ''}
          aria-label=${t(active ? 'status.active' : 'status.inactive')}
        >
          <div style="display:flex;flex-direction:column;align-items:center;gap:var(--space-2)">
            <nuxy-icon
              name=${active ? 'unlock' : 'lock'}
              size="20"
              color=${active ? '--syntax-orange' : '--text-dim'}
            ></nuxy-icon>
            <nuxy-heading level="1">${c.clock}</nuxy-heading>
          </div>
        </nuxy-circular-progress>
        ${active
          ? html`<nuxy-tag variant="orange">${t('status.active')}</nuxy-tag>`
          : html`<nuxy-tag>${t('status.inactive')}</nuxy-tag>`}
        <nuxy-text size="sm" variant="muted">
          ${invalid
            ? t('view.invalid', { max: c.maxMinutes })
            : t(active ? 'detail.activeCaption' : 'detail.lockedCaption')}
        </nuxy-text>
      </div>
    `
  }

  private renderDetails(c: AdminSessionController): TemplateResult {
    const t = c.t.t
    const active = c.active
    const m = c.minutes
    const rows: Array<{ label: string; value: string }> = [
      {
        label: t('detail.length'),
        value: m === null ? '—' : t('actions.minutesValue', { minutes: m }),
      },
    ]
    if (c.endsAt) {
      rows.push({ label: t(active ? 'detail.ends' : 'detail.wouldEnd'), value: c.endsAt })
    }
    rows.push({ label: t('detail.usedBy'), value: t('detail.usedByValue') })
    return html`
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('detail.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
      <nuxy-card-body>
        <nuxy-text size="sm" variant="muted">${t('detail.stepHint')}</nuxy-text>
      </nuxy-card-body>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-admin-session': NuxyToolAdminSessionElement
  }
}
