import { html, nothing } from '@nuxyorg/core'
import type { ListItem } from './types.ts'

export interface ListRowOptions {
  active: boolean
  /** Tag text for tools hidden from home (shown with "Show hidden tools"). */
  hiddenLabel: string
  onClick: (item: ListItem) => void
}

/**
 * One results row: a tool/provider item, or a home category drill-in row
 * (icon, name, "A, B, C +N", count tag).
 */
export function renderListRow(item: ListItem, opts: ListRowOptions) {
  const isCategory = item.kind === 'category'
  return html`
    <nuxy-list-item
      class=${item.hiddenFromHome ? 'nuxy-shell-row--hidden' : ''}
      .active=${opts.active}
      role="option"
      aria-selected=${opts.active ? 'true' : 'false'}
      data-kind=${item.kind ?? 'item'}
      @click=${() => opts.onClick(item)}
    >
      ${item.icon
        ? html`<span class="nuxy-shell-row__icon"
            ><nuxy-icon name=${item.icon} size="16" style="flex-shrink:0"></nuxy-icon
            >${item.attention
              ? html`<span class="nuxy-shell-row__attention" aria-hidden="true"></span>`
              : nothing}</span
          >`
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
