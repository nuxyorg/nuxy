// cspell:words precip
import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { WeatherController, type WeatherRow } from './controller.ts'
import type { DailyPoint, Forecast, ForecastResult, HourlyPoint, TempUnit } from './types.ts'
import {
  compassPoint,
  dayBar,
  formatClock,
  formatTemp,
  formatWallTime,
  formatWeekday,
  hourlyStrip,
  weekRange,
  type TempRange,
} from './utils/format.ts'
import { wmoInfo } from './utils/wmo.ts'

/** Scoped to the tool element (light DOM); only theme tokens, no hard-coded colors. */
const STYLES = html`<style>
  nuxy-tool-weather .wx-now {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  nuxy-tool-weather .wx-now__temp {
    font-size: var(--font-xl);
    font-weight: 500;
    color: var(--text-primary);
  }
  nuxy-tool-weather .wx-hours {
    display: flex;
    gap: var(--space-1);
    overflow-x: auto;
  }
  nuxy-tool-weather .wx-hour {
    flex: 1 0 auto;
    min-width: 3rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-1);
    border-radius: var(--radius-md);
    background: var(--surface-inset);
    font-size: var(--font-xs);
    color: var(--text-muted);
  }
  nuxy-tool-weather .wx-hour__temp {
    font-size: var(--font-sm);
    color: var(--text-primary);
  }
  nuxy-tool-weather .wx-day {
    display: grid;
    grid-template-columns: 3.5rem 1.5rem 2.5rem 1fr 2.5rem 3rem;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
    font-size: var(--font-sm);
    color: var(--text-primary);
  }
  nuxy-tool-weather .wx-day__muted {
    color: var(--text-muted);
    text-align: end;
  }
  nuxy-tool-weather .wx-bar {
    position: relative;
    height: 0.375rem;
    border-radius: var(--radius-sm);
    background: var(--surface-inset);
  }
  nuxy-tool-weather .wx-bar__fill {
    position: absolute;
    top: 0;
    bottom: 0;
    min-width: 0.375rem;
    border-radius: var(--radius-sm);
    background: linear-gradient(90deg, var(--color-info), var(--color-warning));
  }
</style>`

@customElement('nuxy-tool-weather')
export class NuxyToolWeatherElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: WeatherController | null = null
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
    this.controller = new WeatherController(() => this.requestUpdate())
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
    this.style.direction = c.t.dir
    const { error, loading } = c.state
    if (error) {
      return html`<nuxy-alert variant="danger">${t('error.load', { error })}</nuxy-alert>`
    }
    if (loading) {
      return html`<nuxy-loading-state message=${t('detail.loading')}></nuxy-loading-state>`
    }
    const rows = c.rows
    const text = c.parsed.text
    if (rows.length === 0 && !c.searching && !c.state.search.error) {
      const message = text ? t('empty.noMatching', { query: text }) : t('empty.noLocations')
      return html`<nuxy-empty-state message=${message} hint=${t('empty.hint')}></nuxy-empty-state>`
    }

    return html`
      ${STYLES}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderList(rows)}</div>
        <div slot="right">${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderList(rows: WeatherRow[]): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { selectedIndex, checked, search } = c.state
    const selecting = checked.length > 0
    const saved = rows.filter((r) => r.kind === 'saved')
    const results = rows.filter((r) => r.kind === 'result')
    const text = c.parsed.text
    return html`
      <nuxy-section-header label=${c.summary}></nuxy-section-header>
      <nuxy-list active-index=${selectedIndex < saved.length ? selectedIndex : -1}>
        ${saved.map((row, idx) => this.renderRow(row, idx, idx === selectedIndex, selecting))}
      </nuxy-list>
      ${text.length >= 2
        ? html`
            <nuxy-section-header label=${t('section.results')}></nuxy-section-header>
            ${c.searching
              ? html`<nuxy-shimmer-text
                  size="xs"
                  text=${t('section.searching')}
                ></nuxy-shimmer-text>`
              : search.error
                ? html`<nuxy-alert variant="danger"
                    >${t('error.action', { error: search.error })}</nuxy-alert
                  >`
                : results.length === 0
                  ? html`<nuxy-text size="xs" variant="muted"
                      >${t('section.noResults', { query: text })}</nuxy-text
                    >`
                  : html`<nuxy-list active-index=${selectedIndex - saved.length}>
                      ${results.map((row, i) => {
                        const idx = saved.length + i
                        return this.renderRow(row, idx, idx === selectedIndex, false)
                      })}
                    </nuxy-list>`}
          `
        : nothing}
    `
  }

  private renderRow(
    row: WeatherRow,
    idx: number,
    active: boolean,
    selecting: boolean
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const units = c.units
    const slot = c.forecastFor(row.loc)
    const f = slot?.result?.forecast
    const info = f ? wmoInfo(f.current.code, f.current.isDay) : null
    const today = f?.daily[0]
    const meta =
      f && today
        ? `${t(`wmo.${info!.key}`)} · ${t('detail.highLow', {
            max: formatTemp(today.max, units),
            min: formatTemp(today.min, units),
          })}`
        : (row.loc.country ?? '')
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        ${selecting && row.kind === 'saved'
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(row.loc.id)}
              aria-label=${row.loc.name}
              @nuxy-checkbox-change=${() => c.toggleChecked(row.loc.id)}
              @click=${(e: Event) => e.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <nuxy-item-leading size="md"
          ><nuxy-icon name=${row.kind === 'result' ? 'plus' : (info?.icon ?? 'cloud')}></nuxy-icon
        ></nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text>
            ${row.loc.name}
            ${f ? html`<strong>${formatTemp(f.current.temp, units)}</strong>` : nothing}
            ${row.kind === 'saved' && c.isDefault(row.loc)
              ? html`<nuxy-tag variant="blue">${t('item.default')}</nuxy-tag>`
              : nothing}
            ${slot?.result?.stale
              ? html`<nuxy-tag variant="orange">${t('item.stale')}</nuxy-tag>`
              : nothing}
          </nuxy-list-item-text>
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderRight(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const row = c.selected
    if (!row) return html`<nuxy-empty-state message=${t('detail.select')}></nuxy-empty-state>`
    const slot = c.forecastFor(row.loc)
    const heading = html`<nuxy-card-body>
      <nuxy-heading size="md">${row.loc.name}</nuxy-heading>
      ${row.loc.country
        ? html`<nuxy-text size="sm" variant="muted">${row.loc.country}</nuxy-text>`
        : nothing}
    </nuxy-card-body>`
    if (!slot?.result) {
      if (slot?.error) {
        return html`${heading}<nuxy-card-body
            ><nuxy-alert variant="danger"
              >${t('detail.error', { error: slot.error })}</nuxy-alert
            ></nuxy-card-body
          >`
      }
      return html`${heading}<nuxy-card-body>
          <nuxy-skeleton height="48"></nuxy-skeleton>
          <nuxy-skeleton height="120"></nuxy-skeleton>
        </nuxy-card-body>`
    }
    return html`${heading}${this.renderForecast(slot.result, slot.loading)}`
  }

  private renderForecast(result: ForecastResult, refreshing: boolean): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const units = c.units
    const locale = c.t.locale
    const f = result.forecast
    const focus = c.parsed.focus
    const info = wmoInfo(f.current.code, f.current.isDay)
    const today = f.daily[0]
    const updated = formatClock(result.fetchedAt, locale)
    return html`
      <nuxy-card-body>
        <div class="wx-now">
          <nuxy-icon name=${info.icon} size="32"></nuxy-icon>
          <span class="wx-now__temp">${formatTemp(f.current.temp, units)}</span>
          <div>
            <nuxy-text size="sm">${t(`wmo.${info.key}`)}</nuxy-text>
            ${today
              ? html`<nuxy-text size="xs" variant="muted"
                  >${t('detail.highLow', {
                    max: formatTemp(today.max, units),
                    min: formatTemp(today.min, units),
                  })}</nuxy-text
                >`
              : nothing}
          </div>
        </div>
        ${result.stale
          ? html`<nuxy-alert variant="warning"
              >${t('detail.staleNote', { time: updated })}</nuxy-alert
            >`
          : refreshing
            ? html`<nuxy-shimmer-text
                size="xs"
                text=${t('detail.updated', { time: updated })}
              ></nuxy-shimmer-text>`
            : html`<nuxy-text size="xs" variant="muted"
                >${t('detail.updated', { time: updated })}</nuxy-text
              >`}
      </nuxy-card-body>
      ${focus ? nothing : this.renderProperties(f, units)}
      ${focus === 'daily' ? nothing : this.renderHourly(f, units, focus === 'hourly' ? 1 : 3)}
      ${focus === 'hourly' ? nothing : this.renderDaily(f.daily, units)}
    `
  }

  private renderProperties(f: Forecast, units: TempUnit): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const locale = c.t.locale
    const today: DailyPoint | undefined = f.daily[0]
    const rows = [
      { label: t('detail.feelsLike'), value: formatTemp(f.current.feelsLike, units) },
      { label: t('detail.humidity'), value: `${Math.round(f.current.humidity)}%` },
      {
        label: t('detail.wind'),
        value: t('units.wind', {
          speed: Math.round(f.current.windSpeed),
          dir: compassPoint(f.current.windDirection),
        }),
      },
      { label: t('detail.uv'), value: String(Math.round(today?.uvMax ?? f.current.uv)) },
      ...(today
        ? [
            { label: t('detail.precip'), value: `${Math.round(today.precipProb)}%` },
            { label: t('detail.sunrise'), value: formatWallTime(today.sunrise, locale) },
            { label: t('detail.sunset'), value: formatWallTime(today.sunset, locale) },
          ]
        : []),
    ]
    return html`<nuxy-card-body>
      <nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderHourly(f: Forecast, units: TempUnit, step: number): TemplateResult {
    const c = this.controller!
    const locale = c.t.locale
    const hours: HourlyPoint[] = hourlyStrip(f, step)
    return html`<nuxy-card-body>
      <nuxy-section-header label=${c.t.t('section.hourly')}></nuxy-section-header>
      <div class="wx-hours">
        ${hours.map(
          (h) =>
            html`<div class="wx-hour">
              <span>${formatWallTime(h.time, locale).slice(0, 2)}</span>
              <nuxy-icon name=${wmoInfo(h.code, h.isDay).icon}></nuxy-icon>
              <span class="wx-hour__temp">${formatTemp(h.temp, units)}</span>
              ${h.precipProb >= 20 ? html`<span>${Math.round(h.precipProb)}%</span>` : nothing}
            </div>`
        )}
      </div>
    </nuxy-card-body>`
  }

  private renderDaily(days: DailyPoint[], units: TempUnit): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const locale = c.t.locale
    const range: TempRange = weekRange(days)
    return html`<nuxy-card-body>
      <nuxy-section-header label=${t('section.daily')}></nuxy-section-header>
      ${days.map((d, i) => {
        const bar = dayBar(d, range)
        return html`<div class="wx-day">
          <span>${i === 0 ? t('detail.today') : formatWeekday(d.date, locale)}</span>
          <nuxy-icon name=${wmoInfo(d.code, true).icon}></nuxy-icon>
          <span class="wx-day__muted">${formatTemp(d.min, units)}</span>
          <div class="wx-bar">
            <div class="wx-bar__fill" style="left:${bar.left}%;width:${bar.width}%"></div>
          </div>
          <span>${formatTemp(d.max, units)}</span>
          <span class="wx-day__muted">${Math.round(d.precipProb)}%</span>
        </div>`
      })}
    </nuxy-card-body>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-weather': NuxyToolWeatherElement
  }
}
