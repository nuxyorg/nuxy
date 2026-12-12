import { html, nothing, ref, type TemplateResult } from '@nuxyorg/core'
import type { HaEntity, HaProblem } from '../types.ts'
import { problemBadge } from './problems.ts'

export type ProblemTranslate = (key: string, vars?: Record<string, string | number>) => string

type TrackNav = (el: Element | undefined) => void

/**
 * Round `!` badge; severity colors use theme tokens.
 * Prefer `nuxy-ha-problem--inline` in flex rows (tile head, AC header/gauge) so the
 * absolute top-right default does not overlay switches or float in empty header space.
 */
export function renderProblemBadge(
  problems: HaProblem[] | undefined,
  opts: {
    open?: boolean
    onToggle: () => void
    trackNav?: TrackNav
    navId?: string
    className?: string
  }
): TemplateResult | typeof nothing {
  const badge = problems?.length ? problemBadge(problems) : null
  if (!badge) return nothing
  const severity = badge.severity
  const label = badge.count > 1 ? `! ${badge.count}` : '!'
  return html`<button
    type="button"
    class="nuxy-ha-problem ${severity === 'critical' ? 'nuxy-ha-problem--critical' : ''} ${opts.open
      ? 'nuxy-ha-problem--open'
      : ''} ${opts.className ?? ''}"
    data-nav-id=${opts.navId ?? 'problems'}
    ${opts.trackNav ? ref(opts.trackNav) : nothing}
    aria-haspopup="dialog"
    aria-expanded=${opts.open ? 'true' : 'false'}
    aria-label=${label}
    title=${label}
    @click=${(e: Event) => {
      e.stopPropagation()
      opts.onToggle()
    }}
  >
    <span aria-hidden="true">!</span>
    ${badge.count > 1 ? html`<span class="nuxy-ha-problem__count">${badge.count}</span>` : nothing}
  </button>`
}

export function renderProblemPopover(
  entity: HaEntity,
  opts: {
    t: ProblemTranslate
    focusedIndex: number
    onAcknowledge: (problem: HaProblem) => void
    onAction: (problem: HaProblem) => void
    className?: string
  }
): TemplateResult | typeof nothing {
  const problems = entity.problems ?? []
  if (!problems.length) return nothing
  return html`<div
    class="nuxy-ha-problem-pop ${opts.className ?? ''}"
    role="dialog"
    aria-label=${opts.t('problems.title')}
    @click=${(e: Event) => e.stopPropagation()}
  >
    ${problems.map((p, i) => {
      const active = i === opts.focusedIndex
      const title = opts.t(p.titleKey, p.detailVars)
      const detail = opts.t(p.detailKey, p.detailVars)
      const canReset = p.action?.kind === 'resetFilter'
      return html`<div
        class="nuxy-ha-problem-pop__row ${active
          ? 'nuxy-ha-problem-pop__row--active'
          : ''} ${p.severity === 'critical' ? 'nuxy-ha-problem-pop__row--critical' : ''}"
      >
        <div class="nuxy-ha-problem-pop__text">
          <span class="nuxy-ha-problem-pop__title">${title}</span>
          <span class="nuxy-ha-problem-pop__detail">${detail}</span>
        </div>
        <div class="nuxy-ha-problem-pop__actions">
          ${canReset
            ? html`<button
                type="button"
                class="nuxy-ha-problem-pop__btn"
                @click=${() => opts.onAction(p)}
              >
                ${opts.t('climate.filterReset')}
              </button>`
            : nothing}
          <button
            type="button"
            class="nuxy-ha-problem-pop__btn nuxy-ha-problem-pop__btn--ack"
            @click=${() => opts.onAcknowledge(p)}
          >
            ${opts.t('problems.acknowledge')}
            <kbd>A</kbd>
          </button>
        </div>
      </div>`
    })}
  </div>`
}

/** CSS shared by tiles + AC card for the problem badge / popover. */
export const PROBLEM_STYLES = `
  .nuxy-ha-problem {
    appearance: none;
    position: absolute;
    top: 6px;
    right: 6px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 22px;
    height: 22px;
    margin: 0;
    padding: 0 5px;
    border: 1px solid transparent;
    border-radius: 999px;
    background: color-mix(in srgb, var(--color-warning) 18%, transparent);
    color: var(--color-warning);
    font: inherit;
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
  }
  .nuxy-ha-problem--critical {
    background: color-mix(in srgb, var(--color-danger) 18%, transparent);
    color: var(--color-danger);
  }
  .nuxy-ha-problem--open {
    border-color: currentColor;
  }
  .nuxy-ha-problem--inline {
    position: relative;
    top: auto;
    right: auto;
  }
  .nuxy-ha-problem__count {
    font-size: 10px;
    font-weight: 600;
  }
  .nuxy-ha-problem-pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    /* max-content — never % of the badge wrap, or the panel collapses to ~10px. */
    width: max-content;
    min-width: 200px;
    max-width: 260px;
    box-sizing: border-box;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--highlight-border, var(--syntax-comment));
    /*
     * Forced opaque: theme --bg-base can be translucent, which lets Heat / name
     * bleed through. Bottom #000 layer always covers whatever is underneath.
     */
    background:
      linear-gradient(var(--bg-base, #111), var(--bg-base, #111)),
      #000;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.7);
  }
  /* AC card: float under the header, over the body (card-root layer). */
  .nuxy-ha-problem-pop--ac {
    top: 48px;
    left: var(--space-4);
    right: auto;
    width: 260px;
    min-width: 220px;
    max-width: calc(100% - 2 * var(--space-4));
  }
  /* Small tiles: fill under the head; the tile layer paints the solid backdrop. */
  .nuxy-ha-problem-pop--tile {
    top: 34px;
    right: var(--space-3);
    left: var(--space-3);
    bottom: var(--space-3);
    width: auto;
    min-width: 0;
    max-width: none;
    padding: var(--space-2);
    border: 0;
    border-radius: var(--radius-md);
    box-shadow: none;
    background: transparent;
    overflow: auto;
  }
  .nuxy-ha-problem-pop__row {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    border-radius: var(--radius-sm);
  }
  .nuxy-ha-problem-pop__row--active {
    background: color-mix(in srgb, var(--color-warning) 14%, #000);
  }
  .nuxy-ha-problem-pop__row--critical.nuxy-ha-problem-pop__row--active {
    background: color-mix(in srgb, var(--color-danger) 14%, #000);
  }
  .nuxy-ha-problem-pop__title {
    font-size: var(--font-sm);
    font-weight: 600;
    color: var(--color-warning);
  }
  .nuxy-ha-problem-pop__row--critical .nuxy-ha-problem-pop__title {
    color: var(--color-danger);
  }
  .nuxy-ha-problem-pop__detail {
    font-size: var(--font-xs);
    color: var(--text-muted);
    line-height: 1.35;
  }
  .nuxy-ha-problem-pop__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }
  .nuxy-ha-problem-pop__btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 24px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--color-warning) 16%, #000);
    color: var(--color-warning);
    font: inherit;
    font-size: var(--font-xs);
    font-weight: 600;
    cursor: pointer;
  }
  .nuxy-ha-problem-pop__row--critical .nuxy-ha-problem-pop__btn {
    background: color-mix(in srgb, var(--color-danger) 16%, #000);
    color: var(--color-danger);
  }
  .nuxy-ha-problem-pop__btn kbd {
    font-size: 10px;
    opacity: 0.7;
  }
`
