// cspell:words precip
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
import { WeatherController, type WeatherRow } from './controller.ts'
import type { DailyPoint, Forecast, ForecastResult, HourlyPoint, TempUnit } from './types.ts'
import {
  aqiBand,
  compassPoint,
  dayBar,
  formatClock,
  formatPrecipMm,
  formatPressure,
  formatTemp,
  formatVisibility,
  formatWallTime,
  formatWeekday,
  hourlyStrip,
  weekRange,
  type TempRange,
} from './utils/format.ts'
import { wmoInfo } from './utils/wmo.ts'

/** Scoped to the tool element (light DOM); only theme tokens, no hard-coded colors. */
const STYLES = html`<style>
  nuxy-tool-weather nuxy-card-body nuxy-section-header {
    padding-inline: 0 !important; /* beat :host padding; align with card-body content */
    padding-bottom: var(--space-3) !important; /* :host has 0 bottom — title was flush on cards */
  }
  nuxy-tool-weather .wx-detail {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    align-items: start;
  }
  nuxy-tool-weather .wx-detail__col {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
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
  /* Stepped cols from width: 8 → 4 → 3 → 2 (never 6+2 leftovers).
     Container is a light-DOM wrap — CQ on nuxy-card-body (shadow host) does not see slotted kids. */
  nuxy-tool-weather .wx-hours-wrap {
    container-type: inline-size;
  }
  nuxy-tool-weather .wx-hours {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-5);
  }
  @container (min-width: 10rem) {
    nuxy-tool-weather .wx-hours {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  @container (min-width: 14rem) {
    nuxy-tool-weather .wx-hours {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
  @container (min-width: 28rem) {
    nuxy-tool-weather .wx-hours {
      grid-template-columns: repeat(8, minmax(0, 1fr));
    }
  }
  nuxy-tool-weather .wx-hour {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-1);
    border: 1px solid var(--border);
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
    grid-template-columns: 3.5rem 1.5rem 2.5rem 1fr 2.5rem 3.5rem;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
    font-size: var(--font-sm);
    color: var(--text-primary);
  }
  nuxy-tool-weather .wx-spark {
    height: 48px;
    margin-block: var(--space-1);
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
  nuxy-tool-weather .wx-list-status {
    padding: var(--space-2) var(--space-4);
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
      <nuxy-two-panel min-scale="1/4" default-position="1/3">
        <div slot="left">${this.renderList(rows)}</div>
        <div slot="right" ${ref((el) => c.setDetailEl((el as HTMLElement | null) ?? null))}>
          ${this.renderRight()}
        </div>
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
              ? html`<div class="wx-list-status">
                  <nuxy-shimmer-text size="xs" text=${t('section.searching')}></nuxy-shimmer-text>
                </div>`
              : search.error
                ? html`<div class="wx-list-status">
                    <nuxy-alert variant="danger"
                      >${t('error.action', { error: search.error })}</nuxy-alert
                    >
                  </div>`
                : results.length === 0
                  ? html`<div class="wx-list-status">
                      <nuxy-text size="xs" variant="muted"
                        >${t('section.noResults', { query: text })}</nuxy-text
                      >
                    </div>`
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
      <nuxy-list-item
        ?active=${active}
        @click=${() => (row.kind === 'result' ? void c.activateRow(idx) : c.setSelectedIndex(idx))}
      >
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
            ${row.kind === 'result'
              ? html`<nuxy-tag variant="blue">${t('item.add')}</nuxy-tag>`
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
      ${row.kind === 'result'
        ? html`<nuxy-text size="xs" variant="muted">${t('detail.addHint')}</nuxy-text>`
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
      <div class="wx-detail">
        <div class="wx-detail__col">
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
          ${focus ? nothing : this.renderAirQuality(f)}
        </div>
        ${!focus
          ? html`<div class="wx-detail__col">${this.renderProperties(f, units)}</div>`
          : nothing}
      </div>
      ${focus === 'daily' ? nothing : this.renderTempChart(f)}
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
      { label: t('detail.dewPoint'), value: formatTemp(f.current.dewPoint, units) },
      {
        label: t('detail.wind'),
        value: t('units.wind', {
          speed: Math.round(f.current.windSpeed),
          dir: compassPoint(f.current.windDirection),
        }),
      },
      {
        label: t('detail.windGusts'),
        value: t('units.gusts', { speed: Math.round(f.current.windGusts) }),
      },
      { label: t('detail.pressure'), value: formatPressure(f.current.pressure) },
      { label: t('detail.visibility'), value: formatVisibility(f.current.visibility) },
      { label: t('detail.uv'), value: String(Math.round(today?.uvMax ?? f.current.uv)) },
      ...(today
        ? [
            { label: t('detail.precip'), value: `${Math.round(today.precipProb)}%` },
            { label: t('detail.precipSum'), value: formatPrecipMm(today.precipSum) },
            { label: t('detail.sunrise'), value: formatWallTime(today.sunrise, locale) },
            { label: t('detail.sunset'), value: formatWallTime(today.sunset, locale) },
          ]
        : []),
    ]
    return html`<nuxy-card-body>
      <nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderAirQuality(f: Forecast): TemplateResult | typeof nothing {
    const aq = f.airQuality
    if (!aq) return nothing
    const c = this.controller!
    const t = c.t.t
    const band = aqiBand(aq.european)
    const rows = [
      {
        label: t('detail.aqi.european'),
        value: `${Math.round(aq.european)} · ${t(`detail.aqi.${band}`)}`,
      },
      { label: t('detail.aqi.us'), value: String(Math.round(aq.us)) },
      { label: t('detail.aqi.pm25'), value: `${aq.pm25.toFixed(1)} µg/m³` },
      { label: t('detail.aqi.pm10'), value: `${aq.pm10.toFixed(1)} µg/m³` },
      { label: t('detail.aqi.o3'), value: `${Math.round(aq.o3)} µg/m³` },
      { label: t('detail.aqi.no2'), value: `${aq.no2.toFixed(1)} µg/m³` },
    ]
    return html`<nuxy-card-body>
      <nuxy-section-header label=${t('section.airQuality')}></nuxy-section-header>
      <nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderTempChart(f: Forecast): TemplateResult {
    const c = this.controller!
    const series = f.hourly.slice(0, 24).map((h) => h.temp)
    return html`<nuxy-card-body>
      <nuxy-section-header label=${c.t.t('section.tempChart')}></nuxy-section-header>
      <nuxy-sparkline
        class="wx-spark"
        .values=${series}
        .points=${series.length}
        fill
        label=${c.t.t('section.tempChart')}
      ></nuxy-sparkline>
    </nuxy-card-body>`
  }

  private renderHourly(f: Forecast, units: TempUnit, step: number): TemplateResult {
    const c = this.controller!
    const locale = c.t.locale
    const hours: HourlyPoint[] = hourlyStrip(f, step)
    return html`<nuxy-card-body>
      <nuxy-section-header label=${c.t.t('section.hourly')}></nuxy-section-header>
      <div class="wx-hours-wrap">
        <div class="wx-hours">
          ${hours.map(
            (h) =>
              html`<div class="wx-hour">
                <span>${formatWallTime(h.time, locale).slice(0, 2)}</span>
                <nuxy-icon name=${wmoInfo(h.code, h.isDay).icon}></nuxy-icon>
                <span class="wx-hour__temp">${formatTemp(h.temp, units)}</span>
                ${h.precipProb >= 20 ? html`<span>${Math.round(h.precipProb)}%</span>` : nothing}
                ${h.precipMm >= 0.1 ? html`<span>${formatPrecipMm(h.precipMm)}</span>` : nothing}
              </div>`
          )}
        </div>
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
        const precip =
          d.precipSum >= 0.1
            ? formatPrecipMm(d.precipSum)
            : d.precipProb > 0
              ? `${Math.round(d.precipProb)}%`
              : '—'
        return html`<div class="wx-day">
          <span>${i === 0 ? t('detail.today') : formatWeekday(d.date, locale)}</span>
          <nuxy-icon name=${wmoInfo(d.code, true).icon}></nuxy-icon>
          <span class="wx-day__muted">${formatTemp(d.min, units)}</span>
          <div class="wx-bar">
            <div class="wx-bar__fill" style="left:${bar.left}%;width:${bar.width}%"></div>
          </div>
          <span>${formatTemp(d.max, units)}</span>
          <span class="wx-day__muted">${precip}</span>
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
