/**
 * Deprecated ui-default components.
 *
 * None of these is used by a bundled extension, and most don't fit Nuxy's
 * keyboard-first launcher (overlays, hover-only or mouse-only controls). They
 * stay registered for compatibility but are scheduled for removal:
 * - using one logs a console warning (once per tag, see `installDeprecationWarnings`),
 * - `pnpm run nuxy-doctor` rejects them outside ui-default and ui-gallery
 *   (`scripts/lib/doctor-deprecated.mjs` reads this list).
 *
 * Keep this file free of imports: the doctor script loads it directly with Node.
 */

export interface DeprecatedComponent {
  /** Custom element tag, e.g. `nuxy-modal`. */
  tag: string
  /** Why it is deprecated. */
  reason: string
  /** What to use instead, when there is something. */
  replacement?: string
}

const OVERLAY = 'focus-trapping overlays do not fit the keyboard-first flow'
const MOUSE = 'mouse-first control; actions belong to key actions in the status bar'
const UNUSED = 'unused by any extension'

export const DEPRECATED_COMPONENTS: readonly DeprecatedComponent[] = [
  { tag: 'nuxy-modal', reason: OVERLAY, replacement: 'a Ctrl+K palette action' },
  {
    tag: 'nuxy-alert-dialog',
    reason: OVERLAY,
    replacement: 'a hold-to-confirm key action (trigger: "hold")',
  },
  {
    tag: 'nuxy-dropdown-menu',
    reason: OVERLAY,
    replacement: 'Ctrl+K palette actions (showInMenu) or nuxy-select-box',
  },
  { tag: 'nuxy-dropdown-item', reason: OVERLAY, replacement: 'Ctrl+K palette actions' },
  { tag: 'nuxy-dropdown-header', reason: OVERLAY, replacement: 'Ctrl+K palette sections' },
  { tag: 'nuxy-dropdown-divider', reason: OVERLAY, replacement: 'Ctrl+K palette sections' },
  {
    tag: 'nuxy-tooltip',
    reason: 'hover-only; unreachable from the keyboard',
    replacement: 'nuxy-properties-panel or a status bar hint',
  },
  { tag: 'nuxy-button', reason: MOUSE, replacement: 'useToolKeyActions / KeyActionsController' },
  {
    tag: 'nuxy-icon-button',
    reason: MOUSE,
    replacement: 'useToolKeyActions / KeyActionsController',
  },
  {
    tag: 'nuxy-file-input',
    reason: 'drag-and-drop, mouse-only',
    replacement: 'omnibar attachments (manifest providerAccepts)',
  },
  {
    tag: 'nuxy-radio-group',
    reason: UNUSED,
    replacement: 'nuxy-select-box or checked Ctrl+K menu items',
  },
  {
    tag: 'nuxy-pagination',
    reason: 'lists scroll with the keyboard instead of paging',
    replacement: 'nuxy-list',
  },
  { tag: 'nuxy-banner', reason: 'duplicates nuxy-alert', replacement: 'nuxy-alert' },
  {
    tag: 'nuxy-error-state',
    reason: 'duplicates nuxy-empty-state',
    replacement: 'nuxy-empty-state with the error attribute',
  },
  { tag: 'nuxy-tabs', reason: 'duplicates nuxy-chip-bar', replacement: 'nuxy-chip-bar' },
  {
    tag: 'nuxy-code',
    reason: UNUSED,
    replacement: 'inline code in nuxy-markdown-text, or nuxy-code-block',
  },
  {
    tag: 'nuxy-search-input',
    reason: 'tools must not render their own inputs',
    replacement: 'the omnibar query',
  },
  { tag: 'nuxy-stepper', reason: 'no multi-step flows in the launcher; ' + UNUSED },
  { tag: 'nuxy-wizard-section', reason: 'no multi-step flows in the launcher; ' + UNUSED },
  { tag: 'nuxy-avatar', reason: UNUSED },
  { tag: 'nuxy-avatar-group', reason: UNUSED },
  {
    tag: 'nuxy-table-container',
    reason: UNUSED,
    replacement: 'nuxy-properties-panel or nuxy-list',
  },
  { tag: 'nuxy-table-row', reason: UNUSED, replacement: 'nuxy-properties-panel or nuxy-list' },
  { tag: 'nuxy-table-cell', reason: UNUSED, replacement: 'nuxy-properties-panel or nuxy-list' },
  { tag: 'nuxy-data-list', reason: UNUSED, replacement: 'nuxy-properties-panel' },
  { tag: 'nuxy-stat', reason: UNUSED, replacement: 'nuxy-properties-panel' },
  // nuxy-card-body is NOT deprecated: tools use it as their padded panel container.
  { tag: 'nuxy-card', reason: UNUSED, replacement: 'nuxy-list or nuxy-properties-panel' },
  { tag: 'nuxy-card-header', reason: UNUSED, replacement: 'nuxy-section-header' },
  { tag: 'nuxy-card-footer', reason: UNUSED, replacement: 'status bar key actions' },
  { tag: 'nuxy-conversion-card', reason: UNUSED, replacement: 'nuxy-result-card' },
  { tag: 'nuxy-collapsible', reason: UNUSED, replacement: 'nuxy-section-header' },
  { tag: 'nuxy-accordion', reason: UNUSED, replacement: 'nuxy-section-header' },
  {
    tag: 'nuxy-textarea',
    reason: 'tools must not render their own inputs',
    replacement: 'nuxy-markdown-editor',
  },
  {
    tag: 'nuxy-number-input',
    reason: UNUSED,
    replacement: 'nuxy-slider or nuxy-input type="number"',
  },
  { tag: 'nuxy-pin-input', reason: UNUSED },
]

export const DEPRECATED_TAGS: ReadonlySet<string> = new Set(DEPRECATED_COMPONENTS.map((c) => c.tag))

export function deprecationMessage(c: DeprecatedComponent): string {
  const instead = c.replacement ? ` Use ${c.replacement} instead.` : ''
  return `[ui-default] <${c.tag}> is deprecated (${c.reason}) and will be removed.${instead}`
}

interface DefineRegistry {
  define(tag: string, ctor: CustomElementConstructor, options?: ElementDefinitionOptions): void
}

/**
 * Wraps `registry.define` so each deprecated element warns once per tag when it
 * connects. Must run before the components register: browsers read
 * `connectedCallback` at define time, so patching a prototype later has no effect.
 */
export function installDeprecationWarnings(
  list: readonly DeprecatedComponent[] = DEPRECATED_COMPONENTS,
  registry: DefineRegistry = customElements,
  warn: (message: string) => void = (m) => console.warn(m)
): void {
  const byTag = new Map(list.map((c) => [c.tag, c]))
  const warned = new Set<string>()
  const define = registry.define.bind(registry)
  registry.define = (tag, ctor, options) => {
    const entry = byTag.get(tag)
    if (entry) {
      const proto = ctor.prototype as { connectedCallback?: () => void }
      const original = proto.connectedCallback
      proto.connectedCallback = function (this: HTMLElement) {
        if (!warned.has(tag)) {
          warned.add(tag)
          warn(deprecationMessage(entry))
        }
        original?.call(this)
      }
    }
    define(tag, ctor, options)
  }
}
