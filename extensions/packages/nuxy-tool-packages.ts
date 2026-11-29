import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { DeeplinkSource, NuxyToolElement } from '@nuxyorg/core'
import { PackagesController, UPDATE_WARNING_CHOICES } from './controller.ts'
import type { PackageRow, PackageSource } from './types.ts'
import { deeplinkQuery } from './utils/deeplink.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

@customElement('nuxy-tool-packages')
export class NuxyToolPackagesElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string
  /** Origin of the deeplink behind `committedQuery` (set by the tool host). */
  @property({ attribute: false })
  declare deeplinkSource: DeeplinkSource | null

  private controller: PackagesController | null = null
  private _query = ''
  private _appliedDeeplink: string | null = null
  /** Omnibar text an external deeplink put there; the warning lasts until the user changes it. */
  private _externalQuery: string | null = null

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    // Once the user changes the text the deeplink put there it is theirs: no warning again.
    if (this._externalQuery !== null && this._query === this._externalQuery) {
      this._externalQuery = null
    }
    this._query = next
    this.controller?.setQuery(next)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new PackagesController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  /**
   * `nuxy://com.nuxy.packages/<pkgs>` or `…/search?q=<pkgs>` arrives as
   * `committedQuery`; put it in the omnibar so it drives the search like typed
   * text. A committedQuery that just mirrors the typed query is ignored.
   */
  protected updated(): void {
    this.detailBinding.schedule()
    this.applyDeeplink()
  }

  private applyDeeplink(): void {
    const committed = this.committedQuery ?? ''
    if (!committed || committed === this._query || committed === this._appliedDeeplink) return
    this._appliedDeeplink = committed
    const query = deeplinkQuery(committed)
    // A link from outside Nuxy (a web page, a script) chose these package
    // names, not the user: flag them until the user edits the text. An
    // unknown source counts as external.
    this._externalQuery = query !== null && this.deeplinkSource !== 'internal' ? query : null
    if (query !== null && query !== this._query) {
      window.core?.shell?.controlOmniBar?.({ type: 'set', value: query })
    }
  }

  /** True while the omnibar still holds exactly what an external deeplink put there. */
  get showsExternalDeeplinkWarning(): boolean {
    return this._externalQuery !== null && this._query === this._externalQuery
  }

  private renderExternalDeeplinkWarning(
    t: (key: string) => string
  ): TemplateResult | typeof nothing {
    if (!this.showsExternalDeeplinkWarning) return nothing
    return html`<nuxy-alert variant="warning">${t('deeplink.externalWarning')}</nuxy-alert>`
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    const { error } = c.state
    const rows = c.rows
    const trimmed = c.parsed.text

    if (error) return html`<nuxy-alert variant="error">${error}</nuxy-alert>`
    const warning = this.renderExternalDeeplinkWarning(t)
    if (rows.length === 0) {
      if (c.isLoading) {
        const message =
          c.mode === 'remote'
            ? t('empty.searching')
            : c.state.installedLoading
              ? t('loading.installed')
              : t('loading.updates')
        return html`${warning}<nuxy-loading-state message=${message}></nuxy-loading-state>`
      }
      if (c.updatesView) {
        return html`<nuxy-empty-state message=${t('empty.noUpdates')}></nuxy-empty-state>`
      }
      if (c.mode === 'local') {
        return html`<nuxy-empty-state message=${t('empty.noLocal')}></nuxy-empty-state>`
      }
      return html`${warning}<nuxy-empty-state
          message=${t('empty.noMatching', { query: trimmed })}
        ></nuxy-empty-state>`
    }

    return html`
      ${warning}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderList(rows)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderList(rows: PackageRow[]): TemplateResult {
    const c = this.controller!
    const { selectedIndex, checked } = c.state
    const selecting = checked.length > 0
    return html`
      <nuxy-section-header label=${c.summary}></nuxy-section-header>
      <nuxy-list active-index=${selectedIndex}>
        ${rows.map((row, idx) => this.renderRow(row, idx === selectedIndex, idx, selecting))}
      </nuxy-list>
    `
  }

  private renderRow(row: PackageRow, active: boolean, idx: number, selecting: boolean) {
    const c = this.controller!
    const t = c.t.t
    const local = row.local
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        ${selecting
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(row.name)}
              aria-label=${row.name}
              @nuxy-checkbox-change=${() => c.toggleChecked(row)}
              @click=${(e: Event) => e.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <nuxy-list-item-body>
          <nuxy-list-item-text>
            ${row.name}
            ${row.installed && !local
              ? html`<nuxy-tag variant="green">${t('item.installed')}</nuxy-tag>`
              : nothing}
            ${!local && row.sources.length > 1
              ? html`<nuxy-tag variant="blue"
                  >${t('item.sources', { count: row.sources.length })}</nuxy-tag
                >`
              : nothing}
            ${local?.foreign ? html`<nuxy-tag variant="blue">${t('item.aur')}</nuxy-tag>` : nothing}
            ${local?.orphan
              ? html`<nuxy-tag variant="orange">${t('item.orphan')}</nuxy-tag>`
              : nothing}
            ${row.update
              ? html`<nuxy-tag variant="orange"
                  >${t('item.update', { version: row.update.latest })}</nuxy-tag
                >`
              : nothing}
          </nuxy-list-item-text>
          <nuxy-list-item-meta>${row.description}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderRight(): TemplateResult {
    const c = this.controller!
    if (c.state.updateWarning) return this.renderUpdateWarning()
    const row = c.selected
    if (!row) {
      return html`<nuxy-empty-state message=${c.t.t('detail.select')}></nuxy-empty-state>`
    }
    return c.state.picker ? this.renderPicker(row) : this.renderDetail(row)
  }

  /** Partial-upgrade warning: "Update all" (default) or only the selected packages. */
  private renderUpdateWarning(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const index = c.state.updateWarning?.index ?? 0
    const targets = c.partialTargets
    const count = targets.length
    const choices = UPDATE_WARNING_CHOICES.map((choice) =>
      choice === 'all'
        ? { label: t('update.choice.all'), hint: t('update.choice.allHint') }
        : {
            label: t('update.choice.selected', { count }, count),
            hint: t('update.choice.selectedHint'),
          }
    )
    const packages = targets.map((r) => ({
      label: r.name,
      value: r.update ? `${r.update.current} → ${r.update.latest}` : '',
    }))
    return html`
      <nuxy-alert variant="warning">
        <strong>${t('update.warning.title')}</strong> — ${t('update.warning.body')}
      </nuxy-alert>
      <nuxy-card-body>
        <nuxy-text size="xs" variant="muted">${t('update.warning.hint')}</nuxy-text>
      </nuxy-card-body>
      <nuxy-list active-index=${index}>
        ${choices.map(
          (choice, idx) => html`
            <nuxy-list-item ?active=${idx === index}>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${choice.label}</nuxy-list-item-text>
                <nuxy-list-item-meta>${choice.hint}</nuxy-list-item-meta>
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('update.warning.packages')}
          rows=${JSON.stringify(packages)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
    `
  }

  private renderPicker(row: PackageRow): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const index = c.state.picker?.index ?? 0
    return html`
      <nuxy-card-body>
        <nuxy-heading size="sm">${t('picker.title', { name: row.name })}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${t('picker.hint')}</nuxy-text>
      </nuxy-card-body>
      <nuxy-list active-index=${index}>
        ${row.sources.map((source, idx) => this.renderSourceItem(source, idx === index))}
      </nuxy-list>
      ${this.renderFields(row)}
    `
  }

  private renderSourceItem(source: PackageSource, active: boolean): TemplateResult {
    const t = this.controller!.t.t
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>
            ${source.repo}
            ${source.installed
              ? html`<nuxy-tag variant="green">${t('item.installed')}</nuxy-tag>`
              : nothing}
          </nuxy-list-item-text>
          <nuxy-list-item-meta>${source.version}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderDetail(row: PackageRow): TemplateResult {
    const t = this.controller!.t.t
    const sourceRows = row.sources.map((s) => ({
      label: s.repo,
      value: s.installed ? `${s.version} · ${t('item.installed')}` : s.version,
    }))
    if (row.update) {
      sourceRows.push({
        label: t('actions.update'),
        value: `${row.update.current} → ${row.update.latest}`,
      })
    }
    return html`
      <nuxy-card-body>
        <nuxy-heading size="md">${row.name}</nuxy-heading>
        <nuxy-text size="sm">${row.description}</nuxy-text>
      </nuxy-card-body>
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('detail.sources')}
          rows=${JSON.stringify(sourceRows)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
      ${this.renderFields(row)}
    `
  }

  private renderFields(row: PackageRow): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const detail = c.detailFor(row)
    const source = c.detailSource
    let body: TemplateResult
    if (!detail || detail.loading) {
      body = html`<nuxy-shimmer-text size="xs" text=${t('detail.loading')}></nuxy-shimmer-text>`
    } else if (detail.error) {
      body = html`<nuxy-alert variant="error">${t('detail.error')}: ${detail.error}</nuxy-alert>`
    } else {
      const rows = detail.fields.map((f) => ({
        label: t(`detail.fields.${f.id}`),
        value: f.value,
      }))
      body = html`<nuxy-properties-panel
        title=${source?.repo ?? ''}
        rows=${JSON.stringify(rows)}
      ></nuxy-properties-panel>`
    }
    return html`<nuxy-card-body>${body}</nuxy-card-body>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-packages': NuxyToolPackagesElement
  }
}
