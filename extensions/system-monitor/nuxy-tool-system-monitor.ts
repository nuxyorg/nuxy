import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { SystemMonitorController, type Item } from './controller.ts'
import type { Level, View } from './types.ts'
import {
  formatBytes,
  formatMinutes,
  formatPct,
  formatRate,
  formatTemp,
  gib,
} from './utils/format.ts'
import { keySensors } from './utils/parse-hwmon.ts'

const LEVEL_VARIANT: Record<Level, string> = {
  calm: 'success',
  busy: 'warning',
  bottleneck: 'error',
}

interface PropRow {
  label: string
  value: string
}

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
    return html`
      ${c.state.error ? html`<nuxy-alert variant="error">${c.state.error}</nuxy-alert>` : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderSummary(c, view)}</div>
        <div slot="right">${this.renderList(c)}</div>
      </nuxy-two-panel>
    `
  }

  private renderSummary(c: SystemMonitorController, v: View): TemplateResult {
    const t = c.t.t
    const detail = c.verdictDetail
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-3)"
      >
        <nuxy-callout variant=${LEVEL_VARIANT[v.verdict.level]} title=${c.verdictTitle}
          >${detail}${v.psi ? nothing : html` ${t('verdict.noPsi')}`}</nuxy-callout
        >
        ${c.state.paused ? html`<nuxy-tag variant="orange">${t('paused')}</nuxy-tag>` : nothing}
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
      cpuRows.push({ label: t('meter.cores'), value: cores.map((x) => Math.round(x)).join(' ') })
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

  private renderList(c: SystemMonitorController): TemplateResult {
    const t = c.t.t
    const items = c.items
    if (items.length === 0) {
      const q = c.state.query.trim()
      return html`<nuxy-empty-state
        message=${q ? t('empty.noMatch', { query: q }) : t('empty.none')}
      ></nuxy-empty-state>`
    }
    const index = c.state.selectedIndex
    const selected = c.selected
    return html`
      <nuxy-list active-index=${index}>
        ${items.map((item, i) => this.renderItem(c, item, i === index))}
      </nuxy-list>
      ${selected ? this.renderDetails(c, selected) : nothing}
    `
  }

  private renderItem(c: SystemMonitorController, item: Item, active: boolean): TemplateResult {
    const t = c.t.t
    const r = item.row
    const child = item.type === 'proc' && item.parent !== null
    const name = item.type === 'app' ? c.appName(item.row) : item.row.name
    const chevron =
      item.type === 'app' && item.row.count > 1
        ? html`<nuxy-icon
            name=${item.row.expanded ? 'chevron-down' : 'chevron-right'}
            size="14"
          ></nuxy-icon>`
        : nothing
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body style=${child ? 'padding-inline-start:var(--space-5)' : ''}>
          <nuxy-list-item-text ?active=${active}>${chevron}${name}</nuxy-list-item-text>
          <nuxy-list-item-meta>${c.rowMeta(item)}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        ${item.type === 'app' && item.row.pinned
          ? html`<nuxy-tag variant="red">${t('row.cause')}</nuxy-tag>`
          : nothing}
        ${item.type === 'app' && item.row.kind !== 'app'
          ? html`<nuxy-tag>${t(`kind.${item.row.kind}`)}</nuxy-tag>`
          : nothing}
        <nuxy-tag variant=${c.state.sort === 'cpu' ? 'accent' : ''}
          >${formatPct(r.cpuPct)}</nuxy-tag
        >
        <nuxy-tag variant=${c.state.sort === 'memory' ? 'accent' : ''}
          >${formatBytes(r.rssBytes)}</nuxy-tag
        >
      </nuxy-list-item>
    `
  }

  private renderDetails(c: SystemMonitorController, item: Item): TemplateResult | typeof nothing {
    const t = c.t.t
    const rows: PropRow[] = []
    if (item.type === 'proc') {
      rows.push({ label: t('detail.command'), value: item.row.commandLine })
      if (item.row.user) rows.push({ label: t('detail.user'), value: item.row.user })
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
