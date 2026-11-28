import type {
  AudioDevice,
  PowerProfile,
  QuickSettingsSnapshot,
  SectionId,
  ToggleState,
  VpnConnection,
} from '../types.ts'
import { buildRows, type QsQuery, type Row } from './rows.ts'

/** Tiles per row on the dashboard (GNOME's quick settings grid). */
export const TILE_COLS = 2

/** Columns for `n` tiles: two, or one for a lone tile. */
export function tileCols(n: number): number {
  return Math.min(Math.max(1, n), TILE_COLS)
}

/** Panels a tile or slider expands below its row. */
export type MenuId = 'wifi' | 'bluetooth' | 'vpn' | 'power' | 'output' | 'input'

/** Locale key of each menu's title (panel heading, omnibar breadcrumb). */
export const MENU_LABELS: Record<MenuId, string> = {
  wifi: 'toggles.wifi',
  vpn: 'sections.vpnShort',
  bluetooth: 'toggles.bluetooth',
  power: 'sections.power',
  output: 'sections.output',
  input: 'sections.input',
}

export type Tile =
  | { key: string; kind: 'toggle'; toggle: ToggleState; menu: MenuId | null }
  | { key: 'power'; kind: 'power'; active: PowerProfile | null; menu: 'power' }
  | {
      key: 'vpn'
      kind: 'vpn'
      connections: VpnConnection[]
      active: VpnConnection[]
      menu: 'vpn'
    }

export interface VolumeSlider {
  key: 'output' | 'input'
  device: AudioDevice
  menu: 'output' | 'input'
}

export interface Dashboard {
  tiles: Tile[]
  sliders: VolumeSlider[]
  /** Tile columns ({@link tileCols}). */
  cols: number
}

/** Keyboard focus; `col` remembers the tile column when moving to and from sliders. */
export type Focus = { zone: 'tiles' | 'sliders'; index: number; col: number }

/** Tiles shown first, in this order; the rest keep the snapshot order. */
const LEAD = ['wifi', 'bluetooth'] as const

export function buildDashboard(snap: QuickSettingsSnapshot): Dashboard {
  const toggleTile = (toggle: ToggleState): Tile => {
    let menu: MenuId | null = null
    if (toggle.id === 'wifi' && snap.wifi) menu = 'wifi'
    if (toggle.id === 'bluetooth' && snap.bluetooth) menu = 'bluetooth'
    return { key: `toggle:${toggle.id}`, kind: 'toggle', toggle, menu }
  }
  const lead = LEAD.flatMap((id) => snap.toggles.filter((x) => x.id === id))
  const rest = snap.toggles.filter((x) => !(LEAD as readonly string[]).includes(x.id))

  const tiles: Tile[] = lead.map(toggleTile)
  if (snap.vpn?.length) {
    tiles.push({
      key: 'vpn',
      kind: 'vpn',
      connections: snap.vpn,
      active: snap.vpn.filter((v) => v.active),
      menu: 'vpn',
    })
  }
  if (snap.power?.length) {
    tiles.push({
      key: 'power',
      kind: 'power',
      active: snap.power.find((p) => p.active) ?? null,
      menu: 'power',
    })
  }
  tiles.push(...rest.map(toggleTile))

  const sliders: VolumeSlider[] = []
  const sink = snap.audio?.sinks.find((d) => d.isDefault)
  if (sink) sliders.push({ key: 'output', device: sink, menu: 'output' })
  const source = snap.audio?.sources.find((d) => d.isDefault)
  if (source) sliders.push({ key: 'input', device: source, menu: 'input' })

  return { tiles, sliders, cols: tileCols(tiles.length) }
}

export function tileRowCount(tiles: number, cols = TILE_COLS): number {
  return Math.ceil(tiles / cols)
}

const tileFocus = (index: number, cols: number): Focus => ({
  zone: 'tiles',
  index,
  col: index % cols,
})

/** Keeps focus on something that exists after the dashboard changed. */
export function clampFocus(d: Dashboard, f: Focus, cols = d.cols): Focus {
  if (f.zone === 'tiles') {
    if (d.tiles.length) return tileFocus(Math.min(Math.max(f.index, 0), d.tiles.length - 1), cols)
    if (d.sliders.length) return { zone: 'sliders', index: 0, col: 0 }
    return tileFocus(0, cols)
  }
  if (d.sliders.length) {
    return { ...f, index: Math.min(Math.max(f.index, 0), d.sliders.length - 1) }
  }
  if (d.tiles.length) return tileFocus(d.tiles.length - 1, cols)
  return tileFocus(0, cols)
}

export function moveFocus(
  d: Dashboard,
  f: Focus,
  dir: 'up' | 'down' | 'left' | 'right',
  cols = d.cols
): Focus {
  const n = d.tiles.length
  if (f.zone === 'tiles') {
    const row = Math.floor(f.index / cols)
    const lastRow = tileRowCount(n, cols) - 1
    switch (dir) {
      case 'left':
        return tileFocus(Math.max(0, f.index - 1), cols)
      case 'right':
        return tileFocus(Math.min(n - 1, f.index + 1), cols)
      case 'up':
        return row === 0 ? f : tileFocus(f.index - cols, cols)
      case 'down':
        if (row < lastRow) return tileFocus(Math.min(n - 1, f.index + cols), cols)
        return d.sliders.length ? { zone: 'sliders', index: 0, col: f.col } : f
    }
  }
  switch (dir) {
    case 'left':
    case 'right':
      return f
    case 'down':
      return { ...f, index: Math.min(d.sliders.length - 1, f.index + 1) }
    case 'up':
      if (f.index > 0) return { ...f, index: f.index - 1 }
      if (!n) return f
      return tileFocus(Math.min(n - 1, (tileRowCount(n, cols) - 1) * cols + f.col), cols)
  }
}

const MENU_SECTION: Record<MenuId, SectionId> = {
  wifi: 'wifi',
  bluetooth: 'bluetooth',
  vpn: 'vpn',
  power: 'power',
  output: 'output',
  input: 'input',
}

/** The rows a menu lists (same rows as the search list, one section). */
export function menuRows(
  snap: QuickSettingsSnapshot,
  menu: MenuId,
  t: (k: string) => string
): Row[] {
  const section = MENU_SECTION[menu]
  return buildRows(snap, { text: '', sections: new Set() }, t).filter((r) => r.section === section)
}

/** Where a menu opens: the connected network, active profile or default device. */
export function initialMenuIndex(rows: Row[]): number {
  const i = rows.findIndex((r) => {
    switch (r.kind) {
      case 'wifi':
        return r.network.inUse
      case 'power':
        return r.profile.active
      case 'audio':
        return r.device.isDefault
      case 'bluetooth':
        return r.device.connected
      case 'vpn':
        return r.vpn.active
      default:
        return false
    }
  })
  return Math.max(0, i)
}

/** `@wifi` (with no free text) opens the dashboard with that menu expanded. */
export function menuForQuery(q: QsQuery): MenuId | null {
  if (q.text.trim()) return null
  for (const token of q.sections) {
    if (token === 'audio') return 'output'
    if (token === 'wifi' || token === 'bluetooth' || token === 'vpn' || token === 'power') {
      return token
    }
  }
  return null
}
