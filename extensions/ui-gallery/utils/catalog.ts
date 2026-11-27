import type { CatalogEntry } from '../types.ts'

/**
 * Tags deprecated in ui-default. Mirrored here because an extension cannot import
 * another's files; tests/catalog.test.ts keeps the two lists in sync.
 */
const DEPRECATED = new Set([
  'nuxy-modal',
  'nuxy-alert-dialog',
  'nuxy-dropdown-menu',
  'nuxy-tooltip',
  'nuxy-button',
  'nuxy-icon-button',
  'nuxy-file-input',
  'nuxy-radio-group',
  'nuxy-pagination',
  'nuxy-banner',
  'nuxy-error-state',
  'nuxy-tabs',
  'nuxy-code',
  'nuxy-search-input',
  'nuxy-stepper',
  'nuxy-wizard-section',
  'nuxy-avatar',
  'nuxy-table-container',
  'nuxy-card',
  'nuxy-conversion-card',
  'nuxy-collapsible',
  'nuxy-accordion',
  'nuxy-textarea',
  'nuxy-number-input',
  'nuxy-pin-input',
])

const entry = (category: string, id: string, label: string, tag: string): CatalogEntry => ({
  id,
  label,
  category,
  tag,
  ...(DEPRECATED.has(tag) ? { deprecated: true } : {}),
})

/** Every ui-kit element the gallery demos, grouped by category (list order). */
export const CATALOG: CatalogEntry[] = [
  entry('Typography', 'text', 'Text', 'nuxy-text'),
  entry('Typography', 'heading', 'Heading', 'nuxy-heading'),
  entry('Typography', 'label', 'Label', 'nuxy-label'),
  entry('Typography', 'link', 'Link', 'nuxy-link'),
  entry('Typography', 'code', 'Code', 'nuxy-code'),
  entry('Typography', 'code-block', 'Code block', 'nuxy-code-block'),
  entry('Typography', 'markdown-text', 'Markdown text', 'nuxy-markdown-text'),
  entry('Typography', 'shimmer-text', 'Shimmer text', 'nuxy-shimmer-text'),
  entry('Typography', 'kbd', 'Kbd', 'nuxy-kbd'),

  entry('Actions', 'button', 'Button', 'nuxy-button'),
  entry('Actions', 'icon-button', 'Icon button', 'nuxy-icon-button'),
  entry('Actions', 'copy-button', 'Copy button', 'nuxy-copy-button'),
  entry('Actions', 'dropdown-menu', 'Dropdown menu', 'nuxy-dropdown-menu'),

  entry('Inputs', 'input', 'Input', 'nuxy-input'),
  entry('Inputs', 'search-input', 'Search input', 'nuxy-search-input'),
  entry('Inputs', 'textarea', 'Textarea', 'nuxy-textarea'),
  entry('Inputs', 'number-input', 'Number input', 'nuxy-number-input'),
  entry('Inputs', 'pin-input', 'PIN input', 'nuxy-pin-input'),
  entry('Inputs', 'file-input', 'File input', 'nuxy-file-input'),
  entry('Inputs', 'checkbox', 'Checkbox', 'nuxy-checkbox'),
  entry('Inputs', 'switch', 'Switch', 'nuxy-switch'),
  entry('Inputs', 'radio-group', 'Radio group', 'nuxy-radio-group'),
  entry('Inputs', 'slider', 'Slider', 'nuxy-slider'),
  entry('Inputs', 'select-box', 'Select box', 'nuxy-select-box'),
  entry('Inputs', 'option-stepper', 'Option stepper', 'nuxy-option-stepper'),
  entry('Inputs', 'markdown-editor', 'Markdown editor', 'nuxy-markdown-editor'),

  entry('Data display', 'list', 'List', 'nuxy-list'),
  entry('Data display', 'priority-list', 'Priority list', 'nuxy-priority-list'),
  entry('Data display', 'table', 'Table', 'nuxy-table-container'),
  entry('Data display', 'properties-panel', 'Properties panel', 'nuxy-properties-panel'),
  entry('Data display', 'sparkline', 'Sparkline', 'nuxy-sparkline'),
  entry('Data display', 'tag', 'Tag', 'nuxy-tag'),
  entry('Data display', 'avatar', 'Avatar', 'nuxy-avatar'),
  entry('Data display', 'icon', 'Icon', 'nuxy-icon'),
  entry('Data display', 'item-leading', 'Item leading', 'nuxy-item-leading'),
  entry('Data display', 'chat-message', 'Chat message', 'nuxy-chat-message'),

  entry('Cards', 'card', 'Card', 'nuxy-card'),
  entry('Cards', 'result-card', 'Result card', 'nuxy-result-card'),
  entry('Cards', 'compare-card', 'Compare card', 'nuxy-compare-card'),
  entry('Cards', 'conversion-card', 'Conversion card', 'nuxy-conversion-card'),
  entry('Cards', 'poster-card', 'Poster card', 'nuxy-poster-card'),
  entry('Cards', 'media-preview', 'Media preview', 'nuxy-media-preview'),

  entry('Feedback', 'alert', 'Alert', 'nuxy-alert'),
  entry('Feedback', 'banner', 'Banner', 'nuxy-banner'),
  entry('Feedback', 'callout', 'Callout', 'nuxy-callout'),
  entry('Feedback', 'progress-bar', 'Progress bar', 'nuxy-progress-bar'),
  entry('Feedback', 'circular-progress', 'Circular progress', 'nuxy-circular-progress'),
  entry('Feedback', 'gauge', 'Gauge', 'nuxy-gauge'),
  entry('Feedback', 'spinner', 'Spinner', 'nuxy-spinner'),
  entry('Feedback', 'skeleton', 'Skeleton', 'nuxy-skeleton'),
  entry('Feedback', 'loading-state', 'Loading state', 'nuxy-loading-state'),
  entry('Feedback', 'empty-state', 'Empty state', 'nuxy-empty-state'),
  entry('Feedback', 'error-state', 'Error state', 'nuxy-error-state'),
  entry('Feedback', 'tooltip', 'Tooltip', 'nuxy-tooltip'),

  entry('Navigation', 'tabs', 'Tabs', 'nuxy-tabs'),
  entry('Navigation', 'chip-bar', 'Chip bar', 'nuxy-chip-bar'),
  entry('Navigation', 'breadcrumb', 'Breadcrumb', 'nuxy-breadcrumb'),
  entry('Navigation', 'pagination', 'Pagination', 'nuxy-pagination'),
  entry('Navigation', 'stepper', 'Stepper', 'nuxy-stepper'),

  entry('Layout', 'section-header', 'Section header', 'nuxy-section-header'),
  entry('Layout', 'collapsible', 'Collapsible', 'nuxy-collapsible'),
  entry('Layout', 'accordion', 'Accordion', 'nuxy-accordion'),
  entry('Layout', 'grid', 'Grid', 'nuxy-grid'),
  entry('Layout', 'tile', 'Tile', 'nuxy-tile'),
  entry('Layout', 'scroll-area', 'Scroll area', 'nuxy-scroll-area'),
  entry('Layout', 'wizard-section', 'Wizard section', 'nuxy-wizard-section'),
  entry('Layout', 'two-panel', 'Two panel', 'nuxy-two-panel'),

  entry('Overlays', 'modal', 'Modal', 'nuxy-modal'),
  entry('Overlays', 'alert-dialog', 'Alert dialog', 'nuxy-alert-dialog'),
]

export const CATEGORIES: string[] = [...new Set(CATALOG.map((e) => e.category))]

export function filterCatalog(entries: CatalogEntry[], query: string): CatalogEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries
  return entries.filter(
    (e) =>
      e.label.toLowerCase().includes(q) || e.tag.includes(q) || e.category.toLowerCase().includes(q)
  )
}

/** Locale key segment for a category: `Data display` → `dataDisplay`. */
export function categoryKey(category: string): string {
  return category
    .split(/\s+/)
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('')
}

export interface CatalogGroup {
  category: string
  entries: CatalogEntry[]
}

/** Consecutive entries of the same category, in catalog order. */
export function groupCatalog(entries: CatalogEntry[]): CatalogGroup[] {
  const groups: CatalogGroup[] = []
  for (const e of entries) {
    const last = groups.at(-1)
    if (last?.category === e.category) last.entries.push(e)
    else groups.push({ category: e.category, entries: [e] })
  }
  return groups
}

/** Deprecated entries are hidden unless `showDeprecated` is on. */
export function visibleCatalog(entries: CatalogEntry[], showDeprecated: boolean): CatalogEntry[] {
  return showDeprecated ? entries : entries.filter((e) => !e.deprecated)
}
