import { html, nothing, type TemplateResult } from '@nuxyorg/core'
import type { HaEntity } from './types.ts'
import type { HomeAssistantController } from './controller.ts'
import { moreGroups } from './utils/ac-extras.ts'
import type { SectionView } from './utils/views.ts'

function humanize(key: string): string {
  return key.replace(/_/g, ' ')
}

export function renderSectionPanel(
  controller: HomeAssistantController,
  view: SectionView,
  t: (key: string, vars?: Record<string, string | number>) => string
): TemplateResult | typeof nothing {
  const entity = controller.state.entities.find((e) => e.entityId === view.entityId)
  if (!entity) return nothing
  const crumbs = controller.breadcrumb()
  return html`<div class="nuxy-ha-section" data-section=${view.section}>
    <header class="nuxy-ha-section__header">
      <button
        type="button"
        class="nuxy-ha-section__back"
        aria-label=${t('actions.back')}
        @click=${() => controller.backView()}
      >
        ←
      </button>
      <div class="nuxy-ha-section__titles">
        <span class="nuxy-ha-section__crumb">${crumbs.join(' › ')}</span>
      </div>
    </header>
    <nuxy-scroll-area class="nuxy-ha-section__body">
      ${view.section === 'more'
        ? renderMoreSection(controller, entity, t)
        : view.section === 'readings'
          ? renderReadingsSection(entity)
          : view.section === 'history'
            ? renderHistorySection(controller, entity, t)
            : html`<nuxy-text size="sm" variant="muted">${t(view.titleKey)}</nuxy-text>`}
    </nuxy-scroll-area>
  </div>`
}

function renderMoreSection(
  controller: HomeAssistantController,
  entity: HaEntity,
  t: (key: string, vars?: Record<string, string | number>) => string
): TemplateResult {
  const groups = moreGroups(entity)
  const selected = controller.sectionView?.selectedRow ?? 0
  let row = 0
  return html`<div class="nuxy-ha-section__groups">
    ${groups.map((g) => {
      const title = t(`extrasGroups.${g.id}`) || humanize(g.id)
      return html`<section class="nuxy-ha-section__group">
        <h3 class="nuxy-ha-section__group-title">
          ${title === `extrasGroups.${g.id}` ? humanize(g.id) : title}
        </h3>
        ${g.items.map((it) => {
          const index = row++
          const active = index === selected
          const pending = controller.isPending(it.entity.entityId)
          return html`<button
            type="button"
            class="nuxy-ha-section__row ${active ? 'nuxy-ha-section__row--active' : ''}"
            data-row=${String(index)}
            aria-busy=${pending ? 'true' : 'false'}
            @click=${() => {
              controller.updateSectionMemory({ selectedRow: index })
              void controller.activateExtra(entity, it.entity.entityId, `more:${it.key}`)
            }}
          >
            <span class="nuxy-ha-section__row-label"
              >${t(`extras.${it.key}`) || humanize(it.key)}</span
            >
            <span class="nuxy-ha-section__row-value">${it.entity.state}</span>
          </button>`
        })}
      </section>`
    })}
  </div>`
}

function renderReadingsSection(entity: HaEntity): TemplateResult {
  const metrics = entity.related ?? []
  if (!metrics.length) {
    return html`<nuxy-empty-state message="—"></nuxy-empty-state>`
  }
  return html`<div class="nuxy-ha-section__groups">
    <section class="nuxy-ha-section__group">
      ${metrics.map(
        (m) =>
          html`<div class="nuxy-ha-section__row nuxy-ha-section__row--static">
            <span class="nuxy-ha-section__row-label">${m.name}</span>
            <span class="nuxy-ha-section__row-value">${m.display}</span>
          </div>`
      )}
    </section>
  </div>`
}

function renderHistorySection(
  controller: HomeAssistantController,
  entity: HaEntity,
  t: (key: string, vars?: Record<string, string | number>) => string
): TemplateResult {
  const sparkId =
    entity.domain === 'sensor'
      ? entity.entityId
      : (entity.related?.[0]?.entityId ?? entity.entityId)
  const values = controller.state.history[sparkId] ?? []
  if (!values.length) {
    return html`<nuxy-empty-state message=${t('history.none')}></nuxy-empty-state>`
  }
  const compare = controller.state.historyCompareOn
    ? (controller.state.historyCompare[sparkId] ?? [])
    : []
  const nums = values.filter((v): v is number => v != null && Number.isFinite(v))
  const min = nums.length ? Math.min(...nums) : null
  const max = nums.length ? Math.max(...nums) : null
  const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null
  const cursor = controller.state.historyCursor
  const cursorVal = values[Math.min(values.length - 1, Math.max(0, cursor))]
  const range = controller.state.historyRange
  const energy = controller.historyIsEnergy(entity.entityId)
  return html`<div class="nuxy-ha-history">
    <div class="nuxy-ha-history__range">
      ${t(`history.range${range === '24h' ? '24h' : range === '7d' ? '7d' : '30d'}`)}
    </div>
    <nuxy-line-chart
      class="nuxy-ha-history__chart"
      .values=${values}
      .compareValues=${compare}
      .cursor=${cursor}
      .mode=${energy ? 'bars' : 'line'}
      label=${entity.name}
      unit=${entity.unit ?? ''}
    ></nuxy-line-chart>
    <div class="nuxy-ha-history__stats" aria-live="polite">
      <span>${t('history.min')}: ${min == null ? '—' : min.toFixed(1)}</span>
      <span>${t('history.max')}: ${max == null ? '—' : max.toFixed(1)}</span>
      <span>${t('history.avg')}: ${avg == null ? '—' : avg.toFixed(1)}</span>
      <span>${t('history.cursor')}: ${cursorVal == null ? '—' : cursorVal.toFixed(1)}</span>
    </div>
  </div>`
}

export const SECTION_STYLES = `
  .nuxy-ha-stack {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .nuxy-ha-stack__grid {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .nuxy-ha-stack__grid--hidden {
    visibility: hidden;
    pointer-events: none;
    position: absolute;
    inset: 0;
  }
  .nuxy-ha-history {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 8px;
  }
  .nuxy-ha-history__range {
    font-size: 0.85em;
    opacity: 0.75;
  }
  .nuxy-ha-history__chart {
    height: 120px;
  }
  .nuxy-ha-history__stats {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 0.85em;
    opacity: 0.85;
  }
  .nuxy-ha-section {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    animation: nuxy-ha-section-in var(--motion-duration-moderate, 220ms)
      var(--motion-ease-emphasized, ease) both;
  }
  @keyframes nuxy-ha-section-in {
    from {
      opacity: 0;
      transform: translateX(12px);
    }
    to {
      opacity: 1;
      transform: translateX(0);
    }
  }
  :host-context(:root[data-animations='reduced']) .nuxy-ha-section,
  :host-context(:root[data-animations='off']) .nuxy-ha-section {
    animation: none;
  }
  .nuxy-ha-section__header {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--syntax-comment);
  }
  .nuxy-ha-section__back {
    appearance: none;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--font-md);
    cursor: pointer;
    padding: var(--space-1) var(--space-2);
  }
  .nuxy-ha-section__crumb {
    font-size: var(--font-sm);
    color: var(--text-muted);
  }
  .nuxy-ha-section__body {
    flex: 1;
    min-height: 0;
  }
  .nuxy-ha-section__groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-3);
  }
  .nuxy-ha-section__group-title {
    margin: 0 0 var(--space-2);
    font-size: var(--font-xs);
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .nuxy-ha-section__row {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    width: 100%;
    margin: 0 0 var(--space-1);
    padding: var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .nuxy-ha-section__row--static {
    cursor: default;
  }
  .nuxy-ha-section__row--active,
  .nuxy-ha-section__row:hover {
    border-color: var(--control-accent);
    background: color-mix(in srgb, var(--control-accent) 8%, transparent);
  }
  .nuxy-ha-section__row-label {
    font-size: var(--font-sm);
  }
  .nuxy-ha-section__row-value {
    font-size: var(--font-sm);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
`
