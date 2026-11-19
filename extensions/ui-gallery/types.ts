export interface CatalogEntry {
  /** Stable id, also the demo key in `demos.ts`. */
  id: string
  label: string
  category: string
  /** Primary custom element shown by the demo. */
  tag: string
  /** Deprecated in ui-default (mirrors extensions/ui-default/src/deprecated.ts). */
  deprecated?: boolean
}

export interface UiGalleryState {
  query: string
  activeIndex: number
  /** Ctrl+K "Show deprecated": list deprecated components too (default off). */
  showDeprecated: boolean
  /** Selected option of the nested radio group in the Ctrl+K test menu. */
  radio: 'a' | 'b' | 'c'
  /** Toggle state of the Ctrl+K checkbox test items. */
  checks: Record<string, boolean>
}
