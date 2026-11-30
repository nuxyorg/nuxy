import { html, css, nothing, ref, svg as svgPart, type TemplateResult } from '@nuxyorg/core'
import type { HaEntity, HaRelatedMetric } from './types.ts'
import type { HomeAssistantController } from './controller.ts'
import { splitFanModes, usablePresets, type ClimateControl } from './utils/climate-controls.ts'
import { climateStringList } from './utils/domains.ts'
import { acModes, presetLabelKey, tempAdjustable } from './utils/samsung-ac.ts'
import {
  airflowModel,
  airflowPadHull,
  columnInHorizontalSwingRange,
  filterAlert,
  horizontalSwingSide,
  moreGroups,
  motionWindModel,
  outdoorTemperature,
  type AirflowAxis,
} from './utils/ac-extras.ts'
import { climateMetricWarnings } from './utils/related.ts'

/**
 * The AC (climate) card. Layout:
 *   header  name · mode | same-device switch icons | power
 *   left    gauge (the temperature control), fan + air-flow and AI wind icon buttons
 *           (each opens a popover)
 *   right   mode and preset lists (only what works in this mode)
 *   bottom  readings + air quality line, filter alert, More settings list
 *           (SmartThings Extras), sensor grid (M)
 * Off: header + a one-line "when on" summary with the readings.
 *
 * Every interactive element carries `data-nav-id` (+ `ref(trackNav)`) so arrow keys
 * follow on-screen positions and the card's focus ring slides onto it.
 */
export interface AcCardContext {
  item: HaEntity
  index: number
  /** Selected in the grid (not entered). */
  selected: boolean
  /** Keyboard focus is inside this card. */
  focused: boolean
  /** Layout edit mode: ghosted when hidden. */
  layoutEdit?: boolean
  hidden?: boolean
  /** Live link overlay (spec 02): dim + replace power with chip. */
  offline?: boolean
  reconnecting?: boolean
  /** Explicit free-grid placement. */
  gridColumn?: string
  gridRow?: string
  controller: HomeAssistantController
  t: (key: string, vars?: Record<string, string | number>) => string
  isFocus: (controlId: string) => boolean
  isPending: (entityId: string, controlId?: string) => boolean
  trackNav: (el: Element | undefined) => void
  ringRef: (el: Element | undefined) => void
  run: (control: ClimateControl) => void
  onCardClick: () => void
  onTempClick: () => void
  onTempWheel: (e: WheelEvent) => void
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function isEntityOn(entity: HaEntity): boolean {
  const s = entity.state.toLowerCase()
  if (entity.domain === 'lock') return s === 'locked'
  if (entity.domain === 'cover') return s === 'open' || s === 'opening'
  if (entity.domain === 'climate') return s !== 'off'
  return s === 'on' || s === 'home' || s === 'heat' || s === 'cool' || s === 'fan_only'
}

const busy = (extra = ''): TemplateResult =>
  html`<span class="nuxy-ha-busy ${extra}" aria-hidden="true"></span>`

function humanize(value: string): string {
  const spaced = value
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function tr(ctx: AcCardContext, key: string, fallback: string): string {
  const v = ctx.t(key)
  return v === key ? fallback : v
}

function valueLabel(ctx: AcCardContext, value: string): string {
  if (value === 'on') return ctx.t('climate.on')
  if (value === 'off') return ctx.t('climate.off')
  return tr(ctx, `extrasValues.${value}`, humanize(value))
}

/** Mode name as the device calls it (Samsung: fan_only → Purify). */
export function modeLabel(ctx: AcCardContext, item: HaEntity, mode: string): string {
  if (mode === 'off') return ctx.t('climate.off')
  const label = acModes(item).find((m) => m.mode === mode)?.label ?? mode
  return tr(ctx, `climate.modes.${label}`, humanize(mode))
}

function presetLabel(ctx: AcCardContext, item: HaEntity, mode: string): string {
  return tr(ctx, `presets.${presetLabelKey(item, mode)}`, humanize(mode))
}

/** Tone of a mode: heat/auto orange, cool/dry blue, purify/fan green. */
function modeTone(mode: string): string {
  switch (mode) {
    case 'cool':
    case 'dry':
      return 'var(--syntax-operator)'
    case 'fan_only':
      return 'var(--syntax-green)'
    case 'off':
      return 'var(--text-muted)'
    default:
      // heat / auto — always orange (not --control-accent; themes often set that to indigo)
      return 'var(--syntax-orange)'
  }
}

function temps(entity: HaEntity): {
  current: number | null
  target: number | null
  unit: string
  min: number
  max: number
} {
  const a = entity.attributes
  const unitAttr = a.temperature_unit
  return {
    current: typeof a.current_temperature === 'number' ? a.current_temperature : null,
    target: typeof a.temperature === 'number' ? a.temperature : null,
    unit: typeof unitAttr === 'string' && unitAttr ? unitAttr : (entity.unit ?? '°C'),
    min: typeof a.min_temp === 'number' ? a.min_temp : 16,
    max: typeof a.max_temp === 'number' ? a.max_temp : 30,
  }
}

function targetParts(temp: number): { whole: string; frac: string } {
  const [whole, frac] = String(Math.round(temp * 10) / 10).split('.')
  return { whole: whole ?? '', frac: frac ? `.${frac}` : '' }
}

function metric(related: HaRelatedMetric[] | undefined, key: string): HaRelatedMetric | null {
  return related?.find((m) => m.key === key) ?? null
}

// ── Icons (inline stroke SVG, currentColor) ───────────────────────────────────

const icon = (body: unknown, size = 18): TemplateResult =>
  html`<svg
    class="nuxy-ac__icon"
    viewBox="0 0 24 24"
    width=${size}
    height=${size}
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${body}
  </svg>`

const ICONS: Record<string, unknown> = {
  // modes
  auto: svgPart`<path d="M6 19 12 5l6 14" /><path d="M8.5 14h7" />`,
  cool: svgPart`<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="m9.5 4.5 2.5 2 2.5-2M9.5 19.5l2.5-2 2.5 2" />`,
  dry: svgPart`<path d="M12 3.5s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11Z" />`,
  heat: svgPart`<circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />`,
  purify: svgPart`<path d="M3 8h10.5a2.5 2.5 0 1 0-2.5-2.5" /><path d="M3 12h15.5a2.5 2.5 0 1 1-2.5 2.5" /><path d="M3 16h8" />`,
  // presets
  sleep: svgPart`<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /><path d="M15 3h4l-4 4h4" />`,
  quiet: svgPart`<path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5" />`,
  eco: svgPart`<path d="M5 20c0-9 6-15 15-15 0 9-6 15-15 15Z" /><path d="M5 20l8-8" />`,
  boost: svgPart`<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />`,
  wind_free: svgPart`<path d="M3 8h9M3 12h12M3 16h7" /><path d="M16 8h.01M19 12h.01M13 16h.01M20 8h.01" />`,
  wind_free_sleep: svgPart`<path d="M3 11h8M3 15h6M3 19h9" /><path d="M21 9.5A4.5 4.5 0 0 1 15.5 4a4.5 4.5 0 1 0 5.5 5.5Z" />`,
  dry_comfort: svgPart`<path d="M12 3.5s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11Z" /><path d="m9.5 14.5 2 2 3.5-3.5" />`,
  motion_indirect: svgPart`<circle cx="17" cy="6" r="2" /><path d="M17 8v6M14 21l3-7 3 7" /><path d="M3 16C4 9 8 7 12 7M9 4l3 3-3 3" />`,
  // AI wind
  surround: svgPart`<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1" /><path d="M20.5 3.5v5h-5" />`,
  longReach: svgPart`<path d="M3 12h11" /><path d="m10 8 4 4-4 4M16 8l4 4-4 4" />`,
  down: svgPart`<path d="M3 5h18" /><path d="M12 8v12M7 15l5 5 5-5" />`,
  power: svgPart`<path d="M3 7h13M3 12h18M3 17h13" /><path d="m18 4 3 3-3 3" />`,
  windFree: svgPart`<path d="M3 8h9M3 12h12M3 16h7" /><path d="M16 8h.01M19 12h.01M13 16h.01M20 8h.01" />`,
  aiDirect: svgPart`<circle cx="18" cy="6" r="2" /><path d="M18 8v6M15 21l3-7 3 7" /><path d="M3 12h9M9 9l3 3-3 3" />`,
  aiIndirect: svgPart`<circle cx="18" cy="6" r="2" /><path d="M18 8v6M15 21l3-7 3 7" /><path d="M3 17C4 10 8 4 13 3M10 1l3 2-2 3" />`,
  // air-flow state (fan-row button)
  swingV: svgPart`<path d="M12 3v18" /><path d="m8 7 4-4 4 4M8 17l4 4 4-4" />`,
  swingH: svgPart`<path d="M3 12h18" /><path d="m7 8-4 4 4 4M17 8l4 4-4 4" />`,
  swingBoth: svgPart`<path d="M12 3v18M3 12h18" /><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />`,
  airFixed: svgPart`<circle cx="12" cy="12" r="3" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />`,
  windOff: svgPart`<path d="M3 8h9M3 12h13M3 16h7" /><path d="m4 4 16 16" />`,
  wind: svgPart`<path d="M3 8h11a3 3 0 1 0-3-3" /><path d="M3 12h16a3 3 0 1 1-3 3" /><path d="M3 16h6" />`,
  // header / misc
  bulb: svgPart`<path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" />`,
  soundOn: svgPart`<path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a9 9 0 0 1 0 12" />`,
  soundOff: svgPart`<path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="m16 9 5 6M21 9l-5 6" />`,
  moon: svgPart`<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />`,
  sparkle: svgPart`<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />`,
  toggle: svgPart`<rect x="3" y="7" width="18" height="10" rx="5" /><circle cx="16" cy="12" r="2.5" />`,
  powerBtn: svgPart`<path d="M12 3v8" /><path d="M6.4 6.4a8 8 0 1 0 11.2 0" />`,
  alert: svgPart`<circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" />`,
  chevron: svgPart`<path d="m6 9 6 6 6-6" />`,
  dot: svgPart`<circle cx="12" cy="12" r="3" />`,
}

/** Header icon for a same-device switch, from its entity id. */
function linkedIcon(entity: HaEntity): unknown {
  const id = entity.entityId
  if (id.includes('display') || id.includes('light')) return ICONS.bulb
  if (id.includes('sound') || id.includes('beep')) {
    return entity.state === 'on' ? ICONS.soundOn : ICONS.soundOff
  }
  if (id.includes('disturb')) return ICONS.moon
  if (id.includes('purify') || id.includes('spi')) return ICONS.sparkle
  return ICONS.toggle
}

// ── Card ──────────────────────────────────────────────────────────────────────

export function renderAcCard(ctx: AcCardContext): TemplateResult {
  const { item, focused, selected } = ctx
  const mode = item.state.toLowerCase()
  const off = mode === 'off'
  const classes = [
    'nuxy-ha-climate',
    `nuxy-ha-climate--${mode || 'off'}`,
    selected && !focused ? 'nuxy-ha-climate--selected' : '',
    focused ? 'nuxy-ha-climate--focused' : '',
    ctx.hidden ? 'nuxy-ha-climate--hidden' : '',
    ctx.offline || ctx.reconnecting ? 'nuxy-ha-climate--dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const place =
    ctx.gridColumn && ctx.gridRow ? `grid-column:${ctx.gridColumn};grid-row:${ctx.gridRow};` : ''
  return html`
    <div
      class=${classes}
      role="group"
      aria-label=${item.name}
      data-entity-id=${item.entityId}
      data-nav-tile=${String(ctx.index)}
      ${ref(ctx.trackNav)}
      style="${place}--ac-tone:${modeTone(mode)}"
      @click=${(e: Event) => {
        if ((e.target as HTMLElement).closest('button')) return
        ctx.onCardClick()
      }}
    >
      ${focused
        ? html`<div class="nuxy-ha-focus-ring" aria-hidden="true" ${ref(ctx.ringRef)}></div>`
        : nothing}
      ${ctx.layoutEdit && ctx.hidden
        ? html`<span class="nuxy-ha-layout-badge">${ctx.t('layout.hidden')}</span>`
        : nothing}
      ${renderHeader(ctx, mode)} ${off ? renderOffBody(ctx) : renderOnBody(ctx, mode)}
      ${renderMore(ctx)} ${renderSensors(ctx)}
    </div>
  `
}

function renderHeader(ctx: AcCardContext, mode: string): TemplateResult {
  const { item } = ctx
  const off = mode === 'off'
  const power: ClimateControl = { id: 'power', kind: 'power' }
  const powerPending = ctx.isPending(item.entityId, 'power')
  return html`
    <div class="nuxy-ac__head">
      <div class="nuxy-ac__title">
        <span class="nuxy-ac__name">${item.name}</span>
        <span class="nuxy-ac__sub">${modeLabel(ctx, item, mode)}</span>
      </div>
      ${off ? renderFilter(ctx, 'header') : nothing}
      ${item.linked?.length
        ? html`<div class="nuxy-ac__tools">
              ${item.linked.map((l) => {
                const control: ClimateControl = {
                  id: `linked:${l.entityId}`,
                  kind: 'linked',
                  entityId: l.entityId,
                }
                const on = l.state === 'on'
                const pending = ctx.isPending(l.entityId, control.id)
                return html`<button
                  type="button"
                  data-nav-id=${control.id}
                  ${ref(ctx.trackNav)}
                  class="nuxy-ac__icon-btn ${on ? 'nuxy-ac__icon-btn--on' : ''}"
                  title=${`${l.name} · ${on ? ctx.t('climate.on') : ctx.t('climate.off')}`}
                  aria-label=${l.name}
                  aria-pressed=${on ? 'true' : 'false'}
                  aria-busy=${pending ? 'true' : 'false'}
                  @click=${() => ctx.run(control)}
                >
                  ${icon(linkedIcon(l), 16)} ${pending ? busy('nuxy-ha-busy--badge') : nothing}
                </button>`
              })}
            </div>
            <span class="nuxy-ac__divider" aria-hidden="true"></span>`
        : nothing}
      ${ctx.offline || ctx.reconnecting
        ? html`<span
            class="nuxy-ha-link-chip ${ctx.reconnecting ? 'nuxy-ha-link-chip--busy' : ''}"
            role="status"
            title=${ctx.reconnecting
              ? ctx.t('connection.reconnecting')
              : ctx.t('connection.disconnected')}
            aria-label=${ctx.reconnecting
              ? ctx.t('connection.reconnecting')
              : ctx.t('connection.disconnected')}
          >
            <span aria-hidden="true">⌁</span>
            <span
              >${ctx.reconnecting
                ? ctx.t('connection.reconnecting')
                : ctx.t('connection.disconnected')}</span
            >
            ${ctx.reconnecting ? busy('nuxy-ha-busy--badge') : nothing}
          </span>`
        : html`<button
            type="button"
            data-nav-id=${power.id}
            ${ref(ctx.trackNav)}
            class="nuxy-ac__icon-btn nuxy-ac__power ${off ? '' : 'nuxy-ac__icon-btn--on'}"
            title=${off ? ctx.t('climate.on') : ctx.t('climate.off')}
            aria-label=${ctx.t('climate.power')}
            aria-pressed=${off ? 'false' : 'true'}
            aria-busy=${powerPending ? 'true' : 'false'}
            @click=${() => ctx.run(power)}
          >
            ${powerPending ? busy('nuxy-ha-busy--lg') : icon(ICONS.powerBtn, 18)}
          </button>`}
    </div>
  `
}

// ── Left column ───────────────────────────────────────────────────────────────

function renderGauge(ctx: AcCardContext, mode: string): TemplateResult {
  const { item, focused } = ctx
  const { current, target, unit, min, max } = temps(item)
  const editing = focused && ctx.controller.state.climateEdit === 'temp'
  const adjustable = tempAdjustable(item)
  const pending = ctx.isPending(item.entityId, 'temp')
  const parts = target != null ? targetParts(target) : null
  return html`
    <div
      class="nuxy-ac__temp ${editing ? 'nuxy-ac__temp--editing' : ''} ${ctx.isFocus('temp')
        ? 'nuxy-ac__temp--focus'
        : ''} ${adjustable ? '' : 'nuxy-ac__temp--disabled'}"
      data-nav-id="temp"
      ${ref(ctx.trackNav)}
      role="slider"
      aria-label=${ctx.t('climate.target')}
      aria-valuemin=${min}
      aria-valuemax=${max}
      aria-valuenow=${target ?? nothing}
      aria-disabled=${adjustable ? 'false' : 'true'}
      @click=${() => ctx.onTempClick()}
      @wheel=${(e: WheelEvent) => ctx.onTempWheel(e)}
    >
      <nuxy-gauge
        .value=${target ?? min}
        .min=${min}
        .max=${max}
        .secondary=${current}
        size="124"
        stroke-width="9"
        label=${ctx.t('climate.target')}
      >
        <div class="nuxy-ac__gauge-center">
          <span class="nuxy-ac__gauge-mode"
            >${modeLabel(ctx, item, mode)} ${pending && !editing ? busy() : nothing}</span
          >
          ${parts && adjustable
            ? html`<span
                class="nuxy-ac__target ${pending && !editing ? 'nuxy-ha-pending-label' : ''}"
                ><span class="nuxy-ac__target-whole">${parts.whole}</span
                ><span class="nuxy-ac__target-frac">${parts.frac}</span
                ><span class="nuxy-ac__target-unit">${unit}</span></span
              >`
            : html`<span class="nuxy-ac__target-whole">—</span>`}
        </div>
        ${filterAlert(item)
          ? html`<div slot="actions">${renderFilter(ctx, 'gauge')}</div>`
          : nothing}
      </nuxy-gauge>
    </div>
  `
}

/** Collapsed air-flow pill: Fixed / Swing / Vertical / Horizontal — no glyphs. */
function airShort(t: AcCardContext['t'], vertical: AirflowAxis, horizontal: AirflowAxis): string {
  if (!vertical.fixed && !horizontal.fixed) return t('climate.swing')
  if (!vertical.fixed) return t('climate.vertical')
  if (!horizontal.fixed) return t('climate.horizontal')
  return t('climate.fixed')
}

/** Air-flow button glyph: which axes swing (both / vertical / horizontal) or fixed. */
function airIcon(vertical: AirflowAxis, horizontal: AirflowAxis): unknown {
  if (!vertical.fixed && !horizontal.fixed) return ICONS.swingBoth
  if (!vertical.fixed) return ICONS.swingV
  if (!horizontal.fixed) return ICONS.swingH
  return ICONS.airFixed
}

function renderFanRow(ctx: AcCardContext): TemplateResult | typeof nothing {
  const { item, focused } = ctx
  const fanModes = climateStringList(item.attributes, 'fan_modes')
  const air = airflowModel(item)
  if (!fanModes.length && !air) return nothing
  const { levels, extras } = splitFanModes(fanModes)
  const fan = typeof item.attributes.fan_mode === 'string' ? item.attributes.fan_mode : ''
  const active = levels.indexOf(fan)
  const airOpen = focused && ctx.controller.state.climateEdit === 'airflow'
  const airPending =
    !!air &&
    [
      air.vertical.modeEntityId,
      air.horizontal.modeEntityId,
      air.vertical.positionEntityId,
      air.horizontal.positionEntityId,
    ].some((id) => id && ctx.isPending(id))
  return html`
    <div class="nuxy-ac__fan">
      ${fanModes.length
        ? html`<span class="nuxy-ac__label">${ctx.t('climate.fan')}</span>`
        : nothing}
      <div class="nuxy-ac__fan-row">
        ${fanModes.length
          ? html`<div class="nuxy-ac__fan-bars">
                ${levels.map((m, i) => {
                  const control: ClimateControl = { id: `fan:${m}`, kind: 'fan', mode: m }
                  const lit = active >= 0 && i <= active
                  return html`<button
                    type="button"
                    data-nav-id=${control.id}
                    ${ref(ctx.trackNav)}
                    class="nuxy-ac__fan-bar ${lit ? 'nuxy-ac__fan-bar--on' : ''} ${ctx.isPending(
                      item.entityId,
                      control.id
                    )
                      ? 'nuxy-ac__fan-bar--pending'
                      : ''}"
                    style="height:${8 + Math.round((i / Math.max(1, levels.length - 1)) * 14)}px"
                    title=${humanize(m)}
                    aria-label=${`${ctx.t('climate.fan')} ${humanize(m)}`}
                    aria-pressed=${m === fan ? 'true' : 'false'}
                    @click=${() => ctx.run(control)}
                  ></button>`
                })}
              </div>
              ${extras.map((m) => {
                const control: ClimateControl = { id: `fan:${m}`, kind: 'fan', mode: m }
                const on = m === fan
                return html`<button
                  type="button"
                  data-nav-id=${control.id}
                  ${ref(ctx.trackNav)}
                  class="nuxy-ac__pill ${on ? 'nuxy-ac__pill--on' : ''}"
                  aria-pressed=${on ? 'true' : 'false'}
                  @click=${() => ctx.run(control)}
                >
                  ${m.toLowerCase() === 'auto' ? ctx.t('climate.fanAuto') : humanize(m)}
                  ${ctx.isPending(item.entityId, control.id)
                    ? busy('nuxy-ha-busy--badge')
                    : nothing}
                </button>`
              })}`
          : nothing}
        ${air
          ? html`${fanModes.length
                ? html`<span class="nuxy-ac__divider" aria-hidden="true"></span>`
                : nothing}
              <div class="nuxy-ac__air">
                <button
                  type="button"
                  data-nav-id="air"
                  ${ref(ctx.trackNav)}
                  class="nuxy-ac__pill nuxy-ac__icon-pill ${airOpen ? 'nuxy-ac__pill--on' : ''}"
                  aria-haspopup="dialog"
                  aria-expanded=${airOpen ? 'true' : 'false'}
                  aria-label=${`${ctx.t('climate.airflow')} · ${airShort(ctx.t, air.vertical, air.horizontal)}`}
                  title=${`${ctx.t('climate.airflow')} · ${airShort(ctx.t, air.vertical, air.horizontal)}`}
                  aria-busy=${airPending ? 'true' : 'false'}
                  @click=${() =>
                    airOpen ? ctx.controller.endEdit() : ctx.run({ id: 'air', kind: 'air' })}
                >
                  ${icon(airIcon(air.vertical, air.horizontal), 16)}
                  ${airPending ? busy('nuxy-ha-busy--badge') : nothing}
                </button>
                ${airOpen ? renderAirPopover(ctx) : nothing}
              </div>`
          : nothing}
        ${renderWindButton(ctx)}
      </div>
    </div>
  `
}

/** AI Motion Wind: icon button (current mode) right of air-flow; opens a mode list. */
function renderWindButton(ctx: AcCardContext): TemplateResult | typeof nothing {
  const { item, focused } = ctx
  const wind = motionWindModel(item)
  const options = ctx.controller.windOptions(item)
  if (!wind || !options.length) return nothing
  const current = wind.current ?? 'off'
  const open = focused && ctx.controller.state.climateEdit === 'wind'
  const pending = ctx.isPending(wind.entityId)
  const label = `${ctx.t('climate.motionWind')} · ${valueLabel(ctx, current)}`
  return html`<div class="nuxy-ac__air">
    <button
      type="button"
      data-nav-id="wind"
      ${ref(ctx.trackNav)}
      class="nuxy-ac__pill nuxy-ac__icon-pill ${open ? 'nuxy-ac__pill--on' : ''} ${current !== 'off'
        ? 'nuxy-ac__pill--active'
        : ''}"
      aria-haspopup="listbox"
      aria-expanded=${open ? 'true' : 'false'}
      aria-label=${label}
      title=${label}
      aria-busy=${pending ? 'true' : 'false'}
      @click=${() => (open ? ctx.controller.endEdit() : ctx.run({ id: 'wind', kind: 'windMenu' }))}
    >
      ${icon(current === 'off' ? ICONS.windOff : (ICONS[current] ?? ICONS.wind), 16)}
      ${pending ? busy('nuxy-ha-busy--badge') : nothing}
    </button>
    ${open
      ? html`<div
          class="nuxy-ac__air-pop nuxy-ac__wind-pop"
          role="listbox"
          aria-label=${ctx.t('climate.motionWind')}
        >
          <span class="nuxy-ac__label">${ctx.t('climate.motionWind')}</span>
          ${options.map(
            (m, i) =>
              html`<button
                type="button"
                role="option"
                aria-selected=${m === current ? 'true' : 'false'}
                class="nuxy-ac__wind-opt ${m === current ? 'nuxy-ac__wind-opt--on' : ''} ${i ===
                ctx.controller.state.windIndex
                  ? 'nuxy-ac__wind-opt--kbd'
                  : ''}"
                @click=${() => void ctx.controller.chooseWind(i)}
              >
                ${icon(m === 'off' ? ICONS.windOff : (ICONS[m] ?? ICONS.wind), 14)}<span
                  >${valueLabel(ctx, m)}</span
                >
              </button>`
          )}
        </div>`
      : nothing}
  </div>`
}

/** Air-flow popover: locks on the pad's top (horizontal) and left (vertical) edges. */
function renderAirPopover(ctx: AcCardContext): TemplateResult | typeof nothing {
  const air = airflowModel(ctx.item)
  if (!air) return nothing
  const v = air.vertical
  const h = air.horizontal
  const rows = v.positions.length ? v.positions : ['1']
  const cols = h.positions.length ? h.positions : ['1']
  const hSide = horizontalSwingSide(air.swingRange?.value)
  const hull = airflowPadHull(rows, cols, v, h, hSide)
  const c = ctx.controller
  // Keyboard target inside the popover (arrows spill from the pad onto locks / range).
  const airFocus = c.state.airFocus
  // Pad focus: show the hull so one locked cell (circle) vs a swing (box) is obvious.
  const showHull = airFocus === 'pad'
  return html`
    <div class="nuxy-ac__air-pop" role="dialog" aria-label=${ctx.t('climate.airflow')}>
      <div class="nuxy-ac__air-grid">
        <div
          class="nuxy-ac__pad ${v.fixed ? '' : 'nuxy-ac__pad--v-swing'} ${h.fixed
            ? ''
            : 'nuxy-ac__pad--h-swing'}"
          style="--cols:${cols.length};--rows:${rows.length}"
        >
          <div class="nuxy-ac__dots">
            ${rows.map((r) =>
              cols.map((col, colIndex) => {
                const hOn = h.fixed
                  ? col === h.position
                  : columnInHorizontalSwingRange(colIndex, cols.length, hSide)
                const on = (!v.fixed || r === v.position) && hOn
                // White cursor only when both axes are locked onto one cell.
                const cursor = v.fixed && h.fixed && r === v.position && col === h.position
                return html`<button
                  type="button"
                  tabindex="-1"
                  class="nuxy-ac__dot ${on && !cursor ? 'nuxy-ac__dot--on' : ''} ${cursor
                    ? 'nuxy-ac__dot--cursor'
                    : ''}"
                  aria-label=${`${ctx.t('climate.vertical')} ${r} · ${ctx.t('climate.horizontal')} ${col}`}
                  @click=${() => void c.setAirflowPosition(r, col)}
                ></button>`
              })
            )}
          </div>
          <div class="nuxy-ac__overlay" aria-hidden="true">
            ${hull && showHull
              ? html`<span
                  class="nuxy-ac__hull ${hull.single ? 'nuxy-ac__hull--single' : ''}"
                  style="grid-column:${hull.colStart}/${hull.colEnd};grid-row:${hull.rowStart}/${hull.rowEnd}"
                ></span>`
              : nothing}
            ${v.fixed ? nothing : html`<span class="nuxy-ac__sweep nuxy-ac__sweep--v"></span>`}
            ${h.fixed
              ? nothing
              : html`<span
                  class="nuxy-ac__sweep nuxy-ac__sweep--h nuxy-ac__sweep--h-${hSide}"
                ></span>`}
          </div>
        </div>
      </div>
      ${!h.fixed && air.swingRange?.options.length
        ? html`<div
            class="nuxy-ac__range"
            role="radiogroup"
            aria-label=${ctx.t('climate.swingRange')}
          >
            ${air.swingRange.options.map((value, i) => {
              const on = value === air.swingRange!.value
              const kbd = airFocus === 'range' && c.state.airRangeIndex === i
              return html`<button
                type="button"
                role="radio"
                aria-checked=${on ? 'true' : 'false'}
                class="nuxy-ac__range-opt ${on ? 'nuxy-ac__range-opt--on' : ''} ${kbd
                  ? 'nuxy-ac__kbd'
                  : ''}"
                @click=${() => void c.cycleSwingRange(value)}
              >
                ${tr(ctx, `climate.range.${value}`, humanize(value))}
              </button>`
            })}
          </div>`
        : nothing}
    </div>
  `
}

function renderReadings(ctx: AcCardContext): TemplateResult {
  const { item } = ctx
  const { current } = temps(item)
  const outdoor = outdoorTemperature(item)
  const humidity = metric(item.related, 'humidity')
  const cell = (label: string, value: string, dim = false): TemplateResult =>
    html`<div class="nuxy-ac__reading">
      <span class="nuxy-ac__label">${label}</span>
      <span class="nuxy-ac__reading-value ${dim ? 'nuxy-ac__reading-value--dim' : ''}"
        >${value}</span
      >
    </div>`
  return html`
    <div class="nuxy-ac__readings">
      ${cell(ctx.t('climate.room'), current != null ? `${current}°` : '—')}
      ${outdoor ? cell(ctx.t('climate.outdoor'), `${outdoor.value}°`, true) : nothing}
      ${humidity
        ? cell(ctx.t('climate.humidity'), humidity.display.replace(' ', ''), true)
        : nothing}
    </div>
    ${renderAirQuality(ctx)}
  `
}

function renderAirQuality(ctx: AcCardContext): TemplateResult | typeof nothing {
  const related = ctx.item.related ?? []
  const pm25 = metric(related, 'pm2_5')
  const pm10 = metric(related, 'pm10')
  if (!pm25 && !pm10 && !metric(related, 'air_quality')) return nothing
  const bad = climateMetricWarnings(related).length > 0
  const parts = [pm25 ? `PM2.5 ${pm25.state}` : '', pm10 ? `PM10 ${pm10.state}` : ''].filter(
    Boolean
  )
  const text = [bad ? ctx.t('climate.airBad') : ctx.t('climate.airGood'), ...parts].join(' · ')
  return html`<div
    class="nuxy-ac__status ${bad ? 'nuxy-ac__status--warn' : ''}"
    role="status"
    title=${text}
  >
    <span class="nuxy-ac__status-dot" aria-hidden="true"></span>
    <span class="nuxy-ac__status-text">${text}</span>
  </div>`
}

/**
 * Filter needs washing: a round alert icon centred in the gauge's bottom gap while on;
 * in the header (before the switch icons) while off, when the card is small. Enter opens a popover with the message and Reset; Enter there
 * presses Reset, Esc closes.
 */
function renderFilter(
  ctx: AcCardContext,
  place: 'header' | 'gauge'
): TemplateResult | typeof nothing {
  const alert = filterAlert(ctx.item)
  if (!alert) return nothing
  const text =
    alert.status === 'replace' ? ctx.t('climate.filterReplace') : ctx.t('climate.filterWash')
  const usage = alert.usage != null ? ctx.t('climate.filterUsage', { n: alert.usage }) : ''
  const label = usage ? `${text} · ${usage}` : text
  const open = ctx.focused && ctx.controller.state.climateEdit === 'filter'
  const pending = alert.resetEntityId ? ctx.isPending(alert.resetEntityId) : false
  return html`<div
    class="nuxy-ac__air nuxy-ac__filter-wrap nuxy-ac__filter-wrap--${place}"
    @click=${(e: Event) => e.stopPropagation()}
    @wheel=${(e: Event) => e.stopPropagation()}
  >
    <button
      type="button"
      data-nav-id="filter"
      ${ref(ctx.trackNav)}
      class="nuxy-ac__filter ${open ? 'nuxy-ac__filter--open' : ''}"
      aria-haspopup="dialog"
      aria-expanded=${open ? 'true' : 'false'}
      aria-label=${label}
      title=${label}
      aria-busy=${pending ? 'true' : 'false'}
      @click=${() =>
        open ? ctx.controller.endEdit() : ctx.run({ id: 'filter', kind: 'filterMenu' })}
    >
      ${pending ? busy() : icon(ICONS.alert, 14)}
    </button>
    ${open
      ? html`<div class="nuxy-ac__air-pop nuxy-ac__filter-pop" role="dialog" aria-label=${label}>
          <span class="nuxy-ac__filter-title">${icon(ICONS.alert, 14)} ${text}</span>
          ${usage ? html`<span class="nuxy-ac__filter-usage">${usage}</span>` : nothing}
          ${alert.resetEntityId
            ? html`<span class="nuxy-ac__filter-hint">${ctx.t('climate.filterResetHint')}</span>
                <button
                  type="button"
                  class="nuxy-ac__filter-reset nuxy-ac__kbd"
                  aria-busy=${pending ? 'true' : 'false'}
                  @click=${() => void ctx.controller.resetFilter()}
                >
                  ${pending ? busy() : nothing}${ctx.t('climate.filterReset')}
                  <span class="nuxy-ac__filter-key">↵</span>
                </button>`
            : nothing}
        </div>`
      : nothing}
  </div>`
}

// ── Right column: option cards ────────────────────────────────────────────────

function optionCard(
  ctx: AcCardContext,
  control: ClimateControl,
  opts: { on: boolean; label: string; glyph: unknown; tone?: string; pending: boolean }
): TemplateResult {
  return html`<button
    type="button"
    role="radio"
    data-nav-id=${control.id}
    ${ref(ctx.trackNav)}
    class="nuxy-ac__card ${opts.on ? 'nuxy-ac__card--on' : ''}"
    style=${opts.tone ? `--card-tone:${opts.tone}` : nothing}
    aria-checked=${opts.on ? 'true' : 'false'}
    aria-busy=${opts.pending ? 'true' : 'false'}
    title=${opts.label}
    @click=${() => ctx.run(control)}
  >
    ${icon(opts.glyph ?? ICONS.dot, 14)}
    <span class=${opts.pending ? 'nuxy-ha-pending-label' : ''}>${opts.label}</span>
    ${opts.pending ? busy('nuxy-ha-busy--badge') : nothing}
  </button>`
}

function section(title: string, label: string, cards: TemplateResult[]): TemplateResult {
  return html`<div class="nuxy-ac__section">
    <span class="nuxy-ac__label">${title}</span>
    <div class="nuxy-ac__cards" role="radiogroup" aria-label=${label}>${cards}</div>
  </div>`
}

function renderRight(ctx: AcCardContext, mode: string): TemplateResult {
  const { item } = ctx
  const id = item.entityId
  const modeCards = acModes(item).map(({ mode: m, label }) =>
    optionCard(
      ctx,
      { id: `hvac:${m}`, kind: 'hvac', mode: m },
      {
        on: m === mode,
        label: modeLabel(ctx, item, m),
        glyph: ICONS[label === 'fan' ? 'purify' : label],
        tone: modeTone(m),
        pending: ctx.isPending(id, `hvac:${m}`),
      }
    )
  )
  const preset = typeof item.attributes.preset_mode === 'string' ? item.attributes.preset_mode : ''
  const presetCards = usablePresets(item).map((p) =>
    optionCard(
      ctx,
      { id: `preset:${p}`, kind: 'preset', mode: p },
      {
        on: p === preset,
        label: presetLabel(ctx, item, p),
        glyph: ICONS[presetLabelKey(item, p)] ?? ICONS[p],
        pending: ctx.isPending(id, `preset:${p}`),
      }
    )
  )
  return html`<div class="nuxy-ac__right">
    ${modeCards.length ? section(ctx.t('climate.mode'), ctx.t('climate.mode'), modeCards) : nothing}
    ${presetCards.length
      ? section(ctx.t('climate.preset'), ctx.t('climate.preset'), presetCards)
      : nothing}
  </div>`
}

function renderOnBody(ctx: AcCardContext, mode: string): TemplateResult {
  return html`<div class="nuxy-ac__body">
      <div class="nuxy-ac__left">${renderGauge(ctx, mode)} ${renderFanRow(ctx)}</div>
      ${renderRight(ctx, mode)}
    </div>
    <div class="nuxy-ac__footer">${renderReadings(ctx)}</div>`
}

/** Off: one line of what turning on brings back, plus the readings. */
function renderOffBody(ctx: AcCardContext): TemplateResult {
  const { item } = ctx
  const { target, unit } = temps(item)
  const preset = typeof item.attributes.preset_mode === 'string' ? item.attributes.preset_mode : ''
  const fan = typeof item.attributes.fan_mode === 'string' ? item.attributes.fan_mode : ''
  const summary = [
    target != null ? `${target} ${unit}` : '',
    preset && preset !== 'none' ? presetLabel(ctx, item, preset) : '',
    fan
      ? `${ctx.t('climate.fan')} ${fan === 'auto' ? ctx.t('climate.fanAuto') : humanize(fan)}`
      : '',
  ].filter(Boolean)
  return html`<div class="nuxy-ac__off">
    <span class="nuxy-ac__off-summary"
      >${ctx.t('climate.whenOn')}${summary.length ? ` · ${summary.join(' · ')}` : ''}</span
    >
    <div class="nuxy-ac__off-readings">${renderReadings(ctx)}</div>
  </div>`
}

// ── More settings (SmartThings Extras), sensors ───────────────────────────────

function itemLabel(ctx: AcCardContext, key: string, entity: HaEntity): string {
  return tr(ctx, `extras.${key}`, entity.name.replace(/^AC\s+/, ''))
}

function renderMoreRow(ctx: AcCardContext, key: string, entity: HaEntity): TemplateResult {
  const control: ClimateControl = {
    id: `more:${key}`,
    kind: 'extra',
    entityId: entity.entityId,
    key,
  }
  const interactive = ['switch', 'select', 'number', 'button'].includes(entity.domain)
  const pending = ctx.isPending(entity.entityId)
  const editing =
    ctx.controller.state.climateEdit === 'number' &&
    ctx.controller.state.editEntityId === entity.entityId
  const unitRaw = entity.attributes.unit_of_measurement
  const unit = typeof unitRaw === 'string' ? ` ${unitRaw}` : ''
  let value: string
  let kind = ''
  switch (entity.domain) {
    case 'switch':
      value = entity.state === 'on' ? ctx.t('climate.on') : ctx.t('climate.off')
      kind = entity.state === 'on' ? 'on' : ''
      break
    case 'button':
      value = tr(ctx, `extrasActions.${key}`, ctx.t('extrasValues.press'))
      kind = 'action'
      break
    case 'time':
      value = entity.state.slice(0, 5)
      break
    case 'number':
      value = editing ? `‹ ${entity.state}${unit} ›` : `${entity.state}${unit}`
      kind = editing ? 'editing' : ''
      break
    case 'select':
      value = `${valueLabel(ctx, entity.state)} ⟳`
      break
    default:
      value = valueLabel(ctx, entity.state)
  }
  const body = html`<span class="nuxy-ac__more-label">${itemLabel(ctx, key, entity)}</span>
    <span class="nuxy-ac__more-value ${kind ? `nuxy-ac__more-value--${kind}` : ''}"
      >${pending ? busy() : nothing}${pending ? ctx.t('pending.sending') : value}</span
    >`
  if (!interactive) return html`<div class="nuxy-ac__more-row">${body}</div>`
  return html`<button
    type="button"
    data-nav-id=${control.id}
    ${ref(ctx.trackNav)}
    class="nuxy-ac__more-row nuxy-ac__more-row--action"
    aria-busy=${pending ? 'true' : 'false'}
    @click=${() => ctx.run(control)}
  >
    ${body}
  </button>`
}

function renderMore(ctx: AcCardContext): TemplateResult | typeof nothing {
  const groups = moreGroups(ctx.item)
  if (!groups.length) return nothing
  const open = ctx.controller.state.showMore
  const titles = groups.map((g) => tr(ctx, `extrasGroups.${g.id}`, humanize(g.id)))
  return html`<div class="nuxy-ac__more">
    <button
      type="button"
      data-nav-id="more"
      ${ref(ctx.trackNav)}
      class="nuxy-ac__more-toggle ${open ? 'nuxy-ac__more-toggle--open' : ''}"
      aria-expanded=${open ? 'true' : 'false'}
      @click=${() => ctx.run({ id: 'more', kind: 'moreToggle' })}
    >
      <span
        >${ctx.t('climate.more')}
        <span class="nuxy-ac__more-groups">· ${titles.join(', ')}</span></span
      >
      ${icon(ICONS.chevron, 16)}
    </button>
    ${open
      ? html`<div class="nuxy-ac__more-grid">
          ${groups.map(
            (g, i) =>
              html`<div class="nuxy-ac__more-group">
                <span class="nuxy-ac__label">${titles[i]}</span>
                ${g.items.map((it) => renderMoreRow(ctx, it.key, it.entity))}
              </div>`
          )}
        </div>`
      : nothing}
  </div>`
}

/** All same-device sensor readings (toggled with M). */
function renderSensors(ctx: AcCardContext): TemplateResult | typeof nothing {
  const metrics = ctx.item.related ?? []
  if (!metrics.length || !ctx.controller.state.showClimateSensors) return nothing
  return html`<div class="nuxy-ac__sensors">
    ${metrics.map(
      (m) =>
        html`<div class="nuxy-ac__more-row" title=${m.name}>
          <span class="nuxy-ac__more-label">${m.name}</span>
          <span class="nuxy-ac__more-value">${m.display}</span>
        </div>`
    )}
  </div>`
}

// ── Styles ────────────────────────────────────────────────────────────────────

export const acCardStyles = css`
  .nuxy-ac__head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .nuxy-ac__title {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    flex: 1;
    min-width: 0;
  }

  .nuxy-ac__name {
    font-size: var(--font-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .nuxy-ac__sub {
    font-size: var(--font-sm);
    color: var(--text-secondary);
  }

  .nuxy-ac__tools {
    display: flex;
    gap: var(--space-1);
  }

  .nuxy-ac__divider {
    width: 1px;
    height: 20px;
    background: var(--syntax-comment);
    flex-shrink: 0;
  }

  .nuxy-ac__icon,
  .nuxy-ac__icon-btn svg {
    flex-shrink: 0;
  }

  /* Round icon buttons. Off = plain muted icon; on = accent icon on a light accent disc. */
  .nuxy-ac__icon-btn {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    border-radius: 50%;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition:
      color var(--motion-duration-normal) var(--motion-ease-standard),
      background var(--motion-duration-normal) var(--motion-ease-standard),
      border-color var(--motion-duration-normal) var(--motion-ease-standard);
  }

  .nuxy-ac__icon-btn:hover {
    color: var(--text-primary);
  }

  /* On: accent icon on a light accent disc (like the filter alert), no frame. */
  .nuxy-ac__icon-btn--on,
  .nuxy-ac__icon-btn--on:hover {
    color: var(--control-accent);
    background: color-mix(in srgb, var(--control-accent) 14%, transparent);
  }

  .nuxy-ac__power:not(.nuxy-ac__icon-btn--on) {
    border-color: var(--highlight-border, var(--syntax-comment));
  }

  .nuxy-ac__body {
    display: grid;
    grid-template-columns: 156px minmax(0, 1fr);
    gap: var(--space-4);
    align-items: start;
    margin-top: var(--space-2);
  }

  .nuxy-ac__left {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
  }

  /* Mode / preset side by side, each a vertical list of chips. */
  .nuxy-ac__right {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: var(--space-2);
    min-width: 0;
  }

  .nuxy-ac__label {
    font-size: var(--font-xs);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-secondary);
  }

  /* Temperature: fill uses mode tone up to the thumb; track stays muted past it. */
  /* Own layer above the right column: the filter popover opens from the gauge's
     bottom gap (the gauge's actions slot is a transformed box, i.e. its own stack). */
  .nuxy-ac__temp {
    position: relative;
    z-index: 2;
    cursor: pointer;
  }

  .nuxy-ac__temp nuxy-gauge {
    --nuxy-gauge-color: var(--ac-tone);
  }

  .nuxy-ac__temp--disabled {
    cursor: default;
    opacity: 0.55;
  }

  .nuxy-ac__gauge-center {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    line-height: 1;
  }

  .nuxy-ac__gauge-mode {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-sm);
    color: var(--text-secondary);
  }

  .nuxy-ac__target {
    display: flex;
    align-items: flex-start;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  /* Editing: the whole value, half degree included, takes the mode tone. */
  .nuxy-ac__temp--editing .nuxy-ac__target,
  .nuxy-ac__temp--editing .nuxy-ac__target-frac {
    color: var(--ac-tone);
  }

  .nuxy-ac__target-whole {
    font-size: 30px;
    font-weight: 500;
    letter-spacing: -0.03em;
  }

  .nuxy-ac__target-frac {
    font-size: 14px;
    font-weight: 500;
    margin-top: 3px;
    color: var(--text-secondary);
  }

  .nuxy-ac__target-unit {
    font-size: var(--font-sm);
    margin: 4px 0 0 2px;
    color: var(--text-muted);
  }

  /* Fan + air-flow button. Fan: label above the row, left-aligned with the bars like the section labels. */
  .nuxy-ac__fan {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    max-width: 100%;
  }

  .nuxy-ac__fan-row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .nuxy-ac__fan-bars {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 22px;
  }

  .nuxy-ac__fan-bar {
    appearance: none;
    width: 7px;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xs, 2px);
    background: color-mix(in srgb, var(--text-primary) 16%, transparent);
    cursor: pointer;
    transition: background var(--motion-duration-normal) var(--motion-ease-standard);
  }

  .nuxy-ac__fan-bar--on {
    background: var(--ac-tone);
  }

  .nuxy-ac__fan-bar--pending {
    animation: nuxy-ha-pulse 1.2s var(--motion-ease-standard) infinite;
  }

  .nuxy-ac__pill {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 24px;
    margin: 0;
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--font-xs);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .nuxy-ac__pill:hover {
    color: var(--text-primary);
  }

  .nuxy-ac__pill--on,
  .nuxy-ac__pill--on:hover {
    color: var(--ac-tone);
    border-color: var(--ac-tone);
  }

  .nuxy-ac__air {
    position: relative;
  }

  /* Icon-only fan-row buttons (air-flow, AI wind). */
  .nuxy-ac__icon-pill {
    justify-content: center;
    width: 26px;
    padding: 0;
  }

  .nuxy-ac__pill--active {
    color: var(--ac-tone);
  }

  .nuxy-ac__air-pop.nuxy-ac__wind-pop {
    gap: 2px;
    min-width: 148px;
    padding: var(--space-2);
  }

  .nuxy-ac__wind-pop > .nuxy-ac__label {
    padding: var(--space-1) var(--space-2) var(--space-1);
  }

  .nuxy-ac__wind-opt {
    appearance: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 26px;
    margin: 0;
    padding: 0 var(--space-2);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
    cursor: pointer;
  }

  .nuxy-ac__wind-opt:hover {
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  }

  .nuxy-ac__wind-opt--on {
    color: var(--ac-tone);
    font-weight: 600;
  }

  .nuxy-ac__wind-opt--kbd {
    border-color: var(--control-accent);
    background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  }

  .nuxy-ac__air-pop {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    z-index: 4;
    width: max-content;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--highlight-border, var(--syntax-comment));
    background: var(--bg-base, #000);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.7);
    animation: nuxy-ha-menu-in var(--motion-duration-normal) var(--motion-ease-out);
  }

  @keyframes nuxy-ha-menu-in {
    from {
      opacity: 0;
      transform: translateY(calc(-4px * var(--motion-distance, 1)));
    }
  }

  .nuxy-ac__air-grid {
    display: flex;
  }

  /* Keyboard target inside the popover: the same accent ring as the card's focus ring. */
  .nuxy-ac__kbd {
    outline: 2px solid var(--control-accent);
    outline-offset: 2px;
  }

  /* Pad: dots own the grid; overlay mirrors it so hull/sweeps never spawn implicit tracks. */
  .nuxy-ac__pad {
    position: relative;
    width: max-content;
    overflow: visible;
  }

  .nuxy-ac__dots,
  .nuxy-ac__overlay {
    display: grid;
    grid-template-columns: repeat(var(--cols), 28px);
    grid-template-rows: repeat(var(--rows), 26px);
    place-items: center;
  }

  .nuxy-ac__overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: visible;
  }

  .nuxy-ac__dot {
    appearance: none;
    box-sizing: border-box;
    width: 6px;
    height: 6px;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: color-mix(in srgb, var(--text-primary) 18%, transparent);
    cursor: pointer;
    transition:
      width var(--motion-transform-duration, 150ms) var(--motion-ease-out),
      height var(--motion-transform-duration, 150ms) var(--motion-ease-out),
      background var(--motion-duration-normal) var(--motion-ease-standard),
      box-shadow var(--motion-duration-normal) var(--motion-ease-standard);
  }

  .nuxy-ac__dot:hover:not(.nuxy-ac__dot--cursor) {
    background: color-mix(in srgb, var(--text-primary) 50%, transparent);
  }

  .nuxy-ac__dot--on {
    background: var(--control-accent);
    width: 8px;
    height: 8px;
  }

  /* Locked aim point — same white thumb language as <nuxy-gauge>. */
  .nuxy-ac__dot--cursor {
    width: 8px;
    height: 8px;
    background: var(--syntax-variable);
  }

  /*
   * Selection hull: circles one locked cell, or wraps every lit cell while an axis
   * swings (unlock). Shown for pad + lock focus so lock/unlock stays obvious.
   */
  .nuxy-ac__hull {
    box-sizing: border-box;
    margin: 2px;
    border: 2px solid var(--control-accent);
    border-radius: var(--radius-sm, 6px);
    align-self: stretch;
    justify-self: stretch;
  }

  .nuxy-ac__hull--single {
    width: 20px;
    height: 20px;
    margin: 0;
    justify-self: center;
    align-self: center;
    border-radius: 50%;
  }

  /* Span the whole overlay so absolute sweeps never auto-place into a cell. */
  .nuxy-ac__sweep {
    position: absolute;
    grid-column: 1 / -1;
    grid-row: 1 / -1;
  }

  .nuxy-ac__sweep--v {
    left: 0;
    right: 0;
    top: 0;
    height: 20px;
    background: linear-gradient(
      180deg,
      transparent,
      color-mix(in srgb, var(--control-accent) 24%, transparent),
      transparent
    );
    animation: nuxy-ac-sweep-v 2.4s ease-in-out infinite alternate;
  }

  .nuxy-ac__sweep--h {
    top: 0;
    bottom: 0;
    left: 0;
    width: 26px;
    background: linear-gradient(
      90deg,
      transparent,
      color-mix(in srgb, var(--control-accent) 24%, transparent),
      transparent
    );
    animation: nuxy-ac-sweep-h 2.4s ease-in-out infinite alternate;
  }

  .nuxy-ac__sweep--h-left {
    animation-name: nuxy-ac-sweep-h-left;
  }

  .nuxy-ac__sweep--h-right {
    left: 50%;
    animation-name: nuxy-ac-sweep-h-right;
  }

  @keyframes nuxy-ac-sweep-v {
    to {
      top: calc(100% - 20px);
    }
  }

  @keyframes nuxy-ac-sweep-h {
    to {
      left: calc(100% - 26px);
    }
  }

  @keyframes nuxy-ac-sweep-h-left {
    to {
      left: max(0px, calc(50% - 26px));
    }
  }

  @keyframes nuxy-ac-sweep-h-right {
    from {
      left: 50%;
    }
    to {
      left: calc(100% - 26px);
    }
  }

  :host-context(:root[data-animations='off']) .nuxy-ac__sweep,
  :host-context(:root[data-animations='reduced']) .nuxy-ac__sweep {
    animation: none;
  }

  .nuxy-ac__range {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--text-primary) 5%, transparent);
  }

  .nuxy-ac__range-opt {
    appearance: none;
    height: 24px;
    margin: 0;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-xs, 0);
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: var(--font-xs);
    cursor: pointer;
  }

  .nuxy-ac__range-opt--on {
    color: var(--control-accent);
    background: color-mix(in srgb, var(--control-accent) 16%, transparent);
  }

  /* On: readings + air quality on one line under the body. */
  .nuxy-ac__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-4);
    padding-top: var(--space-2);
    border-top: 1px solid var(--syntax-comment);
  }

  .nuxy-ac__footer .nuxy-ac__readings {
    display: flex;
    gap: var(--space-4);
    width: auto;
    padding-top: 0;
    border-top: 0;
  }

  .nuxy-ac__footer .nuxy-ac__reading {
    flex-direction: row;
    align-items: baseline;
    gap: var(--space-1);
  }

  .nuxy-ac__footer .nuxy-ac__reading-value {
    font-size: var(--font-sm);
  }

  /* Readings + status lines */
  .nuxy-ac__readings {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    width: 100%;
    padding-top: var(--space-2);
    border-top: 1px solid var(--syntax-comment);
    text-align: center;
  }

  .nuxy-ac__reading {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .nuxy-ac__reading .nuxy-ac__label {
    text-transform: none;
    letter-spacing: 0;
    font-weight: 400;
  }

  .nuxy-ac__reading-value {
    font-size: var(--font-md);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  .nuxy-ac__reading-value--dim {
    color: var(--text-secondary);
  }

  .nuxy-ac__status {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    max-width: 100%;
    font-size: var(--font-xs);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  /* One line: the full text stays in the title if a long locale overflows. */
  .nuxy-ac__status-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nuxy-ac__status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--syntax-green);
    flex-shrink: 0;
  }

  .nuxy-ac__status--warn .nuxy-ac__status-dot {
    background: var(--syntax-orange);
  }

  /* Filter alert: small orange button under the gauge; details live in its popover. */
  .nuxy-ac__filter-wrap {
    line-height: normal;
  }

  .nuxy-ac__filter {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 50%;
    background: color-mix(in srgb, var(--syntax-orange) 14%, transparent);
    color: var(--syntax-orange);
    cursor: pointer;
  }

  .nuxy-ac__filter:hover {
    background: color-mix(in srgb, var(--syntax-orange) 18%, transparent);
  }

  .nuxy-ac__filter--open {
    border-color: var(--syntax-orange);
  }

  /* Opens down-right from the gauge (left column edge never clips it), down-left from
     the header icon (the card's right edge never clips it). */
  .nuxy-ac__air-pop.nuxy-ac__filter-pop {
    left: -12px;
    gap: var(--space-1);
    width: 220px;
    padding: var(--space-3);
    animation: none;
  }

  .nuxy-ac__filter-wrap--header .nuxy-ac__filter-pop {
    left: auto;
    right: -12px;
  }

  .nuxy-ac__filter-title {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--syntax-orange);
    font-size: var(--font-sm);
    font-weight: 600;
  }

  .nuxy-ac__filter-usage {
    font-size: var(--font-sm);
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .nuxy-ac__filter-hint {
    font-size: var(--font-xs);
    color: var(--text-muted);
    line-height: 1.4;
  }

  .nuxy-ac__filter-reset {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    height: 26px;
    margin-top: var(--space-2);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--syntax-orange) 16%, transparent);
    color: var(--syntax-orange);
    font: inherit;
    font-size: var(--font-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .nuxy-ac__filter-reset.nuxy-ac__kbd {
    outline-color: var(--syntax-orange);
  }

  .nuxy-ac__filter-key {
    font-size: var(--font-xs);
    opacity: 0.7;
  }

  /* Option cards (mode / preset / AI wind): separate, fixed-size; the selected one is
     framed and coloured in the mode tone, the rest are muted, without a frame. */
  .nuxy-ac__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .nuxy-ac__section > .nuxy-ac__label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    letter-spacing: 0.03em;
  }

  .nuxy-ac__cards {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .nuxy-ac__card {
    appearance: none;
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    /* Chip: icon left, label right. */
    min-width: 0;
    height: 24px;
    margin: 0;
    padding: 0 var(--space-2);
    border-radius: var(--radius-md);
    border: 1px solid transparent;
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--font-xs);
    cursor: pointer;
    transition:
      color var(--motion-duration-normal) var(--motion-ease-standard),
      background var(--motion-duration-normal) var(--motion-ease-standard),
      border-color var(--motion-duration-normal) var(--motion-ease-standard);
  }

  .nuxy-ac__card span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nuxy-ac__card:hover {
    color: var(--text-primary);
    background: color-mix(in srgb, var(--text-primary) 8%, transparent);
  }

  .nuxy-ac__card--on,
  .nuxy-ac__card--on:hover {
    color: var(--card-tone, var(--ac-tone));
    border-color: var(--card-tone, var(--ac-tone));
    background: color-mix(in srgb, var(--card-tone, var(--ac-tone)) 10%, transparent);
    font-weight: 600;
  }

  /* Off */
  .nuxy-ac__off {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin-top: var(--space-3);
  }

  .nuxy-ac__off-summary {
    font-size: var(--font-sm);
    color: var(--text-secondary);
  }

  .nuxy-ac__off-readings {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
    max-width: 360px;
  }

  .nuxy-ac__off-readings .nuxy-ac__readings {
    border-top: 0;
    padding-top: 0;
    text-align: left;
  }

  /* More settings: a settings list (label left, value right) */
  .nuxy-ac__more {
    margin-top: 0;
    padding-top: var(--space-1);
    border-top: 1px solid var(--syntax-comment);
  }

  .nuxy-ac__more-toggle {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    height: 28px;
    margin: 0;
    padding: 0 var(--space-1);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--font-sm);
    font-weight: 500;
    cursor: pointer;
  }

  .nuxy-ac__more-toggle:hover {
    color: var(--text-primary);
  }

  .nuxy-ac__more-groups {
    font-weight: 400;
    color: var(--text-muted);
  }

  .nuxy-ac__more-toggle svg {
    transition: transform var(--motion-transform-duration, 150ms) var(--motion-ease-standard);
  }

  .nuxy-ac__more-toggle--open svg {
    transform: rotate(180deg);
  }

  .nuxy-ac__more-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2) var(--space-5);
    padding: var(--space-2) var(--space-1) 0;
  }

  .nuxy-ac__more-group {
    display: flex;
    flex-direction: column;
  }

  .nuxy-ac__more-group .nuxy-ac__label {
    padding: var(--space-3) 0 var(--space-1);
  }

  .nuxy-ac__more-row {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    min-height: 28px;
    margin: 0;
    padding: 0 var(--space-1);
    border: 1px solid transparent;
    border-bottom-color: var(--syntax-comment);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-sm);
    text-align: left;
  }

  .nuxy-ac__more-row--action {
    cursor: pointer;
  }

  .nuxy-ac__more-row--action:hover .nuxy-ac__more-value {
    color: var(--text-primary);
  }

  .nuxy-ac__more-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nuxy-ac__more-value {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex-shrink: 0;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .nuxy-ac__more-value--on {
    color: var(--control-accent);
    font-weight: 500;
  }

  .nuxy-ac__more-value--action {
    color: var(--control-accent);
    font-weight: 500;
  }

  .nuxy-ac__more-value--editing {
    color: var(--control-accent);
    font-weight: 600;
  }

  .nuxy-ac__sensors {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 var(--space-6);
    margin-top: var(--space-3);
  }

  /* Narrow windows: one column */
  .nuxy-ha-climate {
    container-type: inline-size;
  }

  @container (max-width: 420px) {
    .nuxy-ac__body {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`
