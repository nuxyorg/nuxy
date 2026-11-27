export interface TileProps extends Record<string, unknown> {
  icon?: string
  label?: string
  sublabel?: string
  on?: boolean
  active?: boolean
  /** Has an expandable `<nuxy-tile-panel>` (shows a chevron). */
  menu?: boolean
  expanded?: boolean
  dimmed?: boolean
  busy?: boolean
}
export interface TilePanelProps extends Record<string, unknown> {
  icon?: string
  label?: string
  busy?: boolean
}
