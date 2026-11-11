import { html, nothing } from '@nuxyorg/core'
import type { ListItem } from './types.ts'

export interface ListRowOptions {
  active: boolean
  /** Tag text for tools hidden from home (shown with "Show hidden tools"). */
  hiddenLabel: string
  onClick: (item: ListItem) => void
}

/**
 * One results row: a tool/provider item, a home category header (icon, name,
 * "A, B, C +N", count tag, chevron) or a tool indented under an open category.
 */
export function renderListRow(item: ListItem, opts: ListRowOptions) {
  const isCategory = item.kind === 'category'
  const rowClass = [
    item.indent ? 'nuxy-shell-row--indent' : '',
    item.hiddenFromHome ? 'nuxy-shell-row--hidden' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return html`
    <nuxy-list-item
      class=${rowClass}
      .active=${opts.active}
      role="option"
      aria-selected=${opts.active ? 'true' : 'false'}
      aria-expanded=${isCategory ? (item.expanded ? 'true' : 'false') : nothing}
      data-kind=${item.kind ?? 'item'}
      @click=${() => opts.onClick(item)}
    >
      ${item.icon
        ? html`<nuxy-icon name=${item.icon} size="16" style="flex-shrink:0"></nuxy-icon>`
        : nothing}
      <nuxy-list-item-body>
        <nuxy-list-item-text>${item.title}</nuxy-list-item-text>
        ${item.subtitle
          ? html`<nuxy-list-item-meta>${item.subtitle}</nuxy-list-item-meta>`
          : nothing}
      </nuxy-list-item-body>
      ${isCategory
        ? html`
            <nuxy-list-item-actions>
              <nuxy-tag>${item.count ?? 0}</nuxy-tag>
              <nuxy-icon
                name=${item.expanded ? 'chevron-up' : 'chevron-down'}
                size="14"
              ></nuxy-icon>
            </nuxy-list-item-actions>
          `
        : item.hiddenFromHome
          ? html`
              <nuxy-list-item-actions>
                <nuxy-tag>${opts.hiddenLabel}</nuxy-tag>
              </nuxy-list-item-actions>
            `
          : nothing}
    </nuxy-list-item>
  `
}

export interface GlanceRowOptions {
  active: boolean
  /** Segment Enter would run (moved with ←/→ while the row is selected). */
  currentSegment: number
  onSegment: (segment: ListItem) => void
}

/** Compact home glance row: segments joined by "·"; click runs that segment. */
export function renderGlanceRow(item: ListItem, opts: GlanceRowOptions) {
  const segments = item.segments ?? []
  return html`
    <div
      class="nuxy-shell-glance"
      role="option"
      aria-selected=${opts.active ? 'true' : 'false'}
      ?data-active=${opts.active}
    >
      ${segments.map(
        (seg, i) => html`
          ${i > 0 ? html`<span class="nuxy-shell-glance__sep">·</span>` : nothing}
          <span
            class="nuxy-shell-glance__segment"
            ?data-current=${i === opts.currentSegment}
            title=${seg.subtitle ?? seg.title}
            @click=${() => opts.onSegment(seg)}
            >${seg.title}</span
          >
        `
      )}
    </div>
  `
}
