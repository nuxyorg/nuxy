import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { SystemMonitorController, type Column, type ColumnId, type Item } from './controller.ts'
import type { Category, Level, View } from './types.ts'
import {
  formatBytes,
  formatMinutes,
  formatPct,
  formatRate,
  formatTemp,
  gib,
} from './utils/format.ts'
import { keySensors } from './utils/parse-hwmon.ts'

const LEVEL_COLOR: Record<Level, string> = {
  calm: 'var(--syntax-green)',
  busy: 'var(--syntax-constant)',
  bottleneck: 'var(--syntax-invalid)',
}

interface PropRow {
  label: string
  value: string
}

/* In ch: the widest value of each column (`99999999`, `100 %`, `999.9 MB`, `999 KB/s`). */
const COLUMN_WIDTH: Record<ColumnId, string> = {
  name: 'minmax(8ch, 1fr)',
  pid: '8ch',
  cpu: '6ch',
  memory: '8ch',
  io: '9ch',
}

const gridTemplate = (columns: Column[]): string =>
  columns.map((col) => COLUMN_WIDTH[col.id]).join(' ')

/* Light DOM: every rule is scoped to the tool tag. */
const STYLES = html`<style>
  nuxy-tool-system-monitor .sm-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  nuxy-tool-system-monitor .sm-verdict {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: var(--space-2) var(--space-5);
    border-top: 1px solid var(--border-default);
    font-size: var(--font-sm);
    white-space: nowrap;
  }
  nuxy-tool-system-monitor .sm-verdict__dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
  }
  nuxy-tool-system-monitor .sm-verdict__title {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-primary);
  }
  nuxy-tool-system-monitor .sm-verdict__detail {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-muted);
  }
  nuxy-tool-system-monitor .sm-section {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-3) var(--nuxy-list-item-padding-inline, var(--space-5)) var(--space-1);
    font-size: var(--font-xs);
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  nuxy-tool-system-monitor .sm-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  nuxy-tool-system-monitor .sm-head {
    position: sticky;
    top: 0;
    z-index: 1;
    display: grid;
    column-gap: var(--space-3);
    align-items: end;
    padding: var(--space-2) var(--nuxy-list-item-padding-inline, var(--space-5));
    background: var(--bg-base);
    border-bottom: 1px solid var(--border-default);
  }
  nuxy-tool-system-monitor .sm-head__cell {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: var(--font-xs);
    color: var(--text-muted);
  }
  nuxy-tool-system-monitor .sm-head__total {
    font-size: var(--font-md);
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }
  nuxy-tool-system-monitor .sm-head__cell--sorted {
    color: var(--text-accent);
  }
  nuxy-tool-system-monitor .sm-num {
    text-align: end;
    align-items: flex-end;
    font-variant-numeric: tabular-nums;
  }
  nuxy-tool-system-monitor .sm-row {
    display: grid;
    column-gap: var(--space-3);
    align-items: center;
    flex: 1;
    min-width: 0;
    font-size: var(--font-sm);
  }
  nuxy-tool-system-monitor .sm-row__cell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-secondary);
  }
  nuxy-tool-system-monitor .sm-row__name {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-primary);
  }
  /* Every row reserves the tag's height (10px × 1.2 + 2×2px padding + 2px border = 18px),
     so a Cause/status tag appearing never makes the row taller. */
  nuxy-tool-system-monitor .sm-row__name {
    min-height: 18px;
  }
  nuxy-tool-system-monitor .sm-row__name nuxy-tag {
    flex-shrink: 0;
    padding-block: 2px;
    font-size: var(--font-xs);
    line-height: 1.2;
  }
  nuxy-tool-system-monitor .sm-row__label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  nuxy-tool-system-monitor .sm-row__child {
    padding-inline-start: var(--space-5);
  }
  nuxy-tool-system-monitor .sm-row__cell--sorted {
    color: var(--text-primary);
  }
</style>`

@customElement('nuxy-tool-system-monitor')
export class NuxyToolSystemMonitorElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: SystemMonitorController | null = null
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
    this.controller = new SystemMonitorController(() => this.requestUpdate())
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
    const view = c.view
    if (!c.state.loaded || !view) {
      return html`${c.state.error
          ? html`<nuxy-alert variant="error">${c.state.error}</nuxy-alert>`
          : nothing}<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    const error = c.state.error
      ? html`<nuxy-alert variant="error">${c.state.error}</nuxy-alert>`
      : nothing
    const body = c.detailed
      ? html`<nuxy-two-panel min-scale="1/5" default-position="1/3">
          <div slot="left">${this.renderSummary(c, view)}</div>
          <div slot="right">${this.renderTable(c)}${this.renderDetails(c)}</div>
        </nuxy-two-panel>`
      : html`<div class="sm-scroll">${this.renderTable(c)}</div>`
    return html`
      ${STYLES}${error}
      <div class="sm-body">${body}</div>
      ${this.renderVerdict(c, view)}
    `
  }

  /** One line under the table: the verdict, its culprit, and the pause state. */
  private renderVerdict(c: SystemMonitorController, v: View): TemplateResult {
    const t = c.t.t
    const detail = [c.verdictDetail, v.psi ? '' : t('verdict.noPsi')].filter(Boolean).join(' ')
    const title = c.verdictTitle
    return html`
      <div class="sm-verdict" title=${detail ? `${title} ${detail}` : title}>
        <span class="sm-verdict__dot" style="background:${LEVEL_COLOR[v.verdict.level]}"></span>
        <span class="sm-verdict__title">${title}</span>
        ${detail ? html`<span class="sm-verdict__detail">${detail}</span>` : nothing}
        ${c.state.paused ? html`<nuxy-tag variant="orange">${t('paused')}</nuxy-tag>` : nothing}
      </div>
    `
  }

  private renderSummary(c: SystemMonitorController, v: View): TemplateResult {
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-3)"
      >
        ${this.renderMeters(c, v)}
      </div>
    `
  }

  private meter(
    label: string,
    value: string,
    history: Array<number | null>,
    scale: { min?: number; max?: number; color?: string } = {}
  ): TemplateResult {
    return html`
      <nuxy-section-header label=${label} description=${value}></nuxy-section-header>
      <nuxy-sparkline
        .values=${history}
        min=${scale.min ?? 0}
        max=${scale.max ?? ''}
        color=${scale.color ?? ''}
        label=${label}
      ></nuxy-sparkline>
    `
  }

  private props(rows: PropRow[]): TemplateResult | typeof nothing {
    if (rows.length === 0) return nothing
    return html`<nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel>`
  }

  private renderMeters(c: SystemMonitorController, v: View): TemplateResult {
    const t = c.t.t
    const m = v.meters
    const h = v.history
    const unit = v.temperatureUnit
    const cpuRows: PropRow[] = []
    if (m.cpu.load) cpuRows.push({ label: t('meter.load'), value: m.cpu.load.join(' · ') })
    if (m.cpu.mhz !== null) {
      cpuRows.push({
        label: t('meter.clock'),
        value: m.cpu.maxMhz ? `${m.cpu.mhz} / ${m.cpu.maxMhz} MHz` : `${m.cpu.mhz} MHz`,
      })
    }
    const cores = m.cpu.cores.filter((x): x is number => x !== null)
    if (cores.length > 1) {
      cpuRows.push({ label: t('meter.cores'), value: formatPct(Math.max(...cores)) })
    }

    const memRows: PropRow[] = []
    if (m.memory.swapTotalBytes > 0) {
      memRows.push({
        label: t('meter.swap'),
        value: `${gib(m.memory.swapUsedBytes)}/${gib(m.memory.swapTotalBytes)} GB`,
      })
      memRows.push({
        label: t('meter.swapIn'),
        value: `${formatRate(m.memory.swapInBps)} / ${formatRate(m.memory.swapOutBps)}`,
      })
    }

    const diskRows = m.disks.map((d) => ({
      label: d.name,
      value: `${t('meter.read')} ${formatRate(d.readBps)} · ${t('meter.write')} ${formatRate(d.writeBps)} · ${t('meter.busy')} ${formatPct(d.busyPct)}`,
    }))
    const netRows = m.nets.map((n) => ({
      label: n.name,
      value: `${t('meter.down')} ${formatRate(n.rxBps)} · ${t('meter.up')} ${formatRate(n.txBps)}`,
    }))
    const tempRows = keySensors(m.sensors).map((s) => ({
      label: `${s.chip} · ${s.label}`,
      value: formatTemp(s.celsius, unit),
    }))
    const gpuRows = m.gpus.map((g) => ({
      label: g.name,
      value: [
        g.busyPct !== null ? formatPct(g.busyPct) : null,
        g.vramUsedBytes !== null && g.vramTotalBytes
          ? `${t('meter.vram')} ${formatBytes(g.vramUsedBytes)} / ${formatBytes(g.vramTotalBytes)}`
          : null,
        g.celsius !== null ? formatTemp(g.celsius, unit) : null,
      ]
        .filter(Boolean)
        .join(' · '),
    }))
    const battery = m.batteries[0]
    const batteryRows: PropRow[] = battery
      ? [
          battery.watts !== null ? { label: t('meter.draw'), value: `${battery.watts} W` } : null,
          battery.minutesToEmpty !== null
            ? { label: t('meter.toEmpty'), value: formatMinutes(battery.minutesToEmpty) }
            : null,
          battery.minutesToFull !== null
            ? { label: t('meter.toFull'), value: formatMinutes(battery.minutesToFull) }
            : null,
        ].filter((x): x is PropRow => x !== null)
      : []
    const diskTotal = m.disks.reduce((a, d) => a + d.readBps + d.writeBps, 0)
    const netTotal = m.nets.reduce((a, n) => a + n.rxBps + n.txBps, 0)
    const gpuBusy = m.gpus.map((g) => g.busyPct).filter((x): x is number => x !== null)

    return html`
      ${this.meter(t('meter.cpu'), formatPct(m.cpu.pct), h.cpu, { max: 100 })}
      ${this.props(cpuRows)}
      ${this.meter(
        t('meter.memory'),
        `${gib(m.memory.usedBytes)}/${gib(m.memory.totalBytes)} GB`,
        h.memory,
        { max: 100, color: '--syntax-function' }
      )}
      ${this.props(memRows)}
      ${m.disks.length
        ? html`${this.meter(t('meter.disk'), formatRate(diskTotal), h.diskRead, {
            color: '--syntax-constant',
          })}${this.props(diskRows)}`
        : nothing}
      ${m.nets.length
        ? html`${this.meter(t('meter.network'), formatRate(netTotal), h.netRx, {
            color: '--syntax-string',
          })}${this.props(netRows)}`
        : nothing}
      ${m.gpus.length
        ? html`${this.meter(
            t('meter.gpu'),
            gpuBusy.length ? formatPct(Math.max(...gpuBusy)) : '—',
            h.gpu,
            { max: 100, color: '--syntax-tag' }
          )}${this.props(gpuRows)}`
        : nothing}
      ${battery
        ? html`${this.meter(
            t('meter.battery'),
            battery.percent !== null ? `${battery.percent} % · ${battery.status}` : battery.status,
            h.battery,
            { max: 100, color: '--syntax-green' }
          )}${this.props(batteryRows)}`
        : nothing}
      ${tempRows.length
        ? html`<nuxy-section-header label=${t('meter.temperatures')}></nuxy-section-header>
            ${this.props(tempRows)}`
        : nothing}
    `
  }

  private renderTable(c: SystemMonitorController): TemplateResult {
    const t = c.t.t
    const columns = c.columns
    const template = gridTemplate(columns)
    const head = html`<div class="sm-head" style="grid-template-columns:${template}">
      ${columns.map(
        (col) =>
          html`<div
            class="sm-head__cell ${col.id === 'name' ? '' : 'sm-num'} ${col.sorted
              ? 'sm-head__cell--sorted'
              : ''}"
          >
            <span class="sm-head__total">${col.total ?? '\u00a0'}</span>
            <span>${col.label}${col.sorted ? ' ▾' : ''}</span>
          </div>`
      )}
    </div>`
    const items = c.items
    if (items.length === 0) {
      const q = c.state.query.trim()
      return html`${head}<nuxy-empty-state
          message=${q ? t('empty.noMatch', { query: q }) : t('empty.none')}
        ></nuxy-empty-state>`
    }
    const index = c.state.selectedIndex
    const counts = new Map<Category, number>()
    for (const item of items) {
      if (item.type === 'proc' && item.parent) continue
      const s = c.sectionOf(item)
      counts.set(s, (counts.get(s) ?? 0) + 1)
    }
    let section: Category | null = null
    return html`
      ${head}
      <nuxy-list active-index=${index}>
        ${items.map((item, i) => {
          const s = c.sectionOf(item)
          const header =
            s === section
              ? nothing
              : html`<div class="sm-section">
                  <span>${t(`section.${s}`)}</span><span>${counts.get(s) ?? 0}</span>
                </div>`
          section = s
          return html`${header}${this.renderRow(c, item, i === index, columns, template)}`
        })}
      </nuxy-list>
    `
  }

  private renderRow(
    c: SystemMonitorController,
    item: Item,
    active: boolean,
    columns: Column[],
    template: string
  ): TemplateResult {
    const t = c.t.t
    const cells = c.cells(item)
    const status = c.statusText(item.key)
    const child = item.type === 'proc' && item.parent !== null
    const chevron =
      item.type === 'app' && item.row.count > 1
        ? html`<nuxy-icon
            name=${item.row.expanded ? 'chevron-down' : 'chevron-right'}
            size="14"
          ></nuxy-icon>`
        : nothing
    const name = html`<div class="sm-row__cell sm-row__name ${child ? 'sm-row__child' : ''}">
      ${chevron}<span class="sm-row__label">${cells.name}</span>
      ${item.type === 'app' && item.row.pinned
        ? html`<nuxy-tag variant="red">${t('row.cause')}</nuxy-tag>`
        : nothing}
      ${status ? html`<nuxy-tag variant="orange">${status}</nuxy-tag>` : nothing}
    </div>`
    return html`
      <nuxy-list-item ?active=${active}>
        <div class="sm-row" style="grid-template-columns:${template}">
          ${columns.map((col) =>
            col.id === 'name'
              ? name
              : html`<div class="sm-row__cell sm-num ${col.sorted ? 'sm-row__cell--sorted' : ''}">
                  ${cells[col.id]}
                </div>`
          )}
        </div>
      </nuxy-list-item>
    `
  }

  private renderDetails(c: SystemMonitorController): TemplateResult | typeof nothing {
    const t = c.t.t
    const item = c.selected
    if (!item) return nothing
    const rows: PropRow[] = []
    if (item.type === 'proc') {
      rows.push({ label: t('detail.command'), value: item.row.commandLine })
      if (item.row.user) rows.push({ label: t('detail.user'), value: item.row.user })
    } else if (item.row.unit) {
      rows.push({ label: t('detail.unit'), value: item.row.unit })
    }
    const blocked = c.blockedText(item)
    if (blocked) rows.push({ label: t('detail.stop'), value: blocked })
    else {
      if (item.row.stop) rows.push({ label: t('detail.stop'), value: item.row.stop })
      if (item.row.forceStop) rows.push({ label: t('detail.force'), value: item.row.forceStop })
    }
    if (rows.length === 0) return nothing
    return html`<nuxy-card-body>
      <nuxy-properties-panel
        title=${item.type === 'app' ? c.appName(item.row) : item.row.name}
        rows=${JSON.stringify(rows)}
      ></nuxy-properties-panel>
    </nuxy-card-body>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-system-monitor': NuxyToolSystemMonitorElement
  }
}
