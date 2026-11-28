import { describe, it, expect } from 'vitest'
import type { QuickSettingsSnapshot } from '../types.ts'
import {
  TILE_COLS,
  buildDashboard,
  clampFocus,
  initialMenuIndex,
  menuForQuery,
  menuRows,
  moveFocus,
  tileRowCount,
  tileCols,
  type Dashboard,
  type Focus,
} from '../utils/dashboard.ts'
import { parseQsQuery } from '../utils/rows.ts'

const t = (key: string): string => key

function snap(over: Partial<QuickSettingsSnapshot> = {}): QuickSettingsSnapshot {
  return {
    toggles: [
      { id: 'wifi', on: true },
      { id: 'bluetooth', on: true },
      { id: 'airplane', on: false },
      { id: 'nightLight', on: false },
      { id: 'dnd', on: false },
      { id: 'darkStyle', on: true },
      { id: 'idleLock', on: true },
    ],
    power: [
      { name: 'power-saver', active: false, degraded: null },
      { name: 'balanced', active: true, degraded: null },
      { name: 'performance', active: false, degraded: null },
    ],
    audio: {
      sinks: [
        { id: 76, name: 'HDMI', volume: 0, muted: true, isDefault: false },
        { id: 79, name: 'Pods', volume: 0.42, muted: false, isDefault: true },
      ],
      sources: [{ id: 34, name: 'Mic', volume: 0.8, muted: false, isDefault: true }],
    },
    wifi: {
      device: 'wlan0',
      enabled: true,
      known: ['Nexus'],
      networks: [
        {
          ssid: 'Other',
          signal: 60,
          security: 'WPA2',
          channel: 1,
          frequency: 2412,
          inUse: false,
          known: false,
        },
        {
          ssid: 'Nexus',
          signal: 80,
          security: 'WPA2',
          channel: 36,
          frequency: 5180,
          inUse: true,
          known: true,
        },
      ],
    },
    bluetooth: { powered: true, devices: [] },
    missing: [],
    ...over,
  }
}

describe('buildDashboard', () => {
  it('orders tiles Wi-Fi, Bluetooth, Power, then the other toggles', () => {
    const d = buildDashboard(snap())
    expect(d.tiles.map((x) => x.key)).toEqual([
      'toggle:wifi',
      'toggle:bluetooth',
      'power',
      'toggle:airplane',
      'toggle:nightLight',
      'toggle:dnd',
      'toggle:darkStyle',
      'toggle:idleLock',
    ])
  })

  it('gives Wi-Fi, Bluetooth and Power a menu, plain toggles none', () => {
    const d = buildDashboard(snap())
    const menus = Object.fromEntries(d.tiles.map((x) => [x.key, x.menu]))
    expect(menus['toggle:wifi']).toBe('wifi')
    expect(menus['toggle:bluetooth']).toBe('bluetooth')
    expect(menus.power).toBe('power')
    expect(menus['toggle:nightLight']).toBeNull()
  })

  it('drops the Wi-Fi / Bluetooth menu when their CLI is missing, and Power without profiles', () => {
    const d = buildDashboard(snap({ wifi: null, bluetooth: null, power: null }))
    const wifi = d.tiles.find((x) => x.key === 'toggle:wifi')
    expect(wifi?.menu).toBeNull()
    expect(d.tiles.some((x) => x.key === 'power')).toBe(false)
  })

  it('has one slider per default audio device', () => {
    const d = buildDashboard(snap())
    expect(d.sliders.map((s) => [s.key, s.device.id])).toEqual([
      ['output', 79],
      ['input', 34],
    ])
    const none = buildDashboard(snap({ audio: null }))
    expect(none.sliders).toEqual([])
  })
})

describe('tileCols', () => {
  it('uses two columns like GNOME (one when there is a single tile)', () => {
    expect([0, 1, 2, 3, 7, 10].map((n) => tileCols(n))).toEqual([1, 1, 2, 2, 2, 2])
  })

  it('buildDashboard uses it, and focus moves by that many', () => {
    const vpn = [
      {
        name: 'wg0',
        uuid: 'u',
        type: 'wireguard' as const,
        active: false,
        managedBy: 'networkmanager' as const,
      },
    ]
    const d = buildDashboard(snap({ vpn })) // 9 tiles
    expect(d.cols).toBe(2)
    expect(moveFocus(d, { zone: 'tiles', index: 1, col: 1 }, 'down')).toEqual({
      zone: 'tiles',
      index: 3,
      col: 1,
    })
  })
})

describe('VPN tile', () => {
  const vpn = [
    {
      name: 'wg0',
      uuid: 'u-wg',
      type: 'wireguard' as const,
      active: true,
      managedBy: 'networkmanager' as const,
    },
    {
      name: 'Office',
      uuid: 'u-office',
      type: 'vpn' as const,
      active: false,
      managedBy: 'networkmanager' as const,
    },
  ]

  it('comes right after Bluetooth with a menu, only when a VPN profile exists', () => {
    const d = buildDashboard(snap({ vpn }))
    expect(d.tiles.map((x) => x.key).slice(0, 4)).toEqual([
      'toggle:wifi',
      'toggle:bluetooth',
      'vpn',
      'power',
    ])
    const tile = d.tiles.find((x) => x.key === 'vpn')!
    expect(tile.menu).toBe('vpn')
    expect(tile.kind === 'vpn' && tile.active.map((v) => v.name)).toEqual(['wg0'])
    expect(buildDashboard(snap({ vpn: [] })).tiles.some((x) => x.key === 'vpn')).toBe(false)
    expect(buildDashboard(snap({ vpn: null })).tiles.some((x) => x.key === 'vpn')).toBe(false)
  })

  it('its menu lists the profiles and starts on the active one', () => {
    const rows = menuRows(snap({ vpn }), 'vpn', t)
    expect(rows.map((r) => r.key)).toEqual(['vpn:u-wg', 'vpn:u-office'])
    expect(initialMenuIndex(rows)).toBe(0)
    expect(menuForQuery(parseQsQuery('@vpn'))).toBe('vpn')
  })
})

describe('moveFocus', () => {
  const d: Dashboard = buildDashboard(snap()) // 8 tiles = 4 rows of 2, 2 sliders
  const tile = (index: number): Focus => ({ zone: 'tiles', index, col: index % TILE_COLS })

  it('moves left/right through tiles and clamps at the ends', () => {
    expect(moveFocus(d, tile(0), 'right')).toEqual(tile(1))
    expect(moveFocus(d, tile(3), 'right')).toEqual(tile(4))
    expect(moveFocus(d, tile(0), 'left')).toEqual(tile(0))
    expect(moveFocus(d, tile(7), 'right')).toEqual(tile(7))
  })

  it('moves up/down a tile row', () => {
    expect(moveFocus(d, tile(1), 'down')).toEqual(tile(3))
    expect(moveFocus(d, tile(3), 'up')).toEqual(tile(1))
    expect(moveFocus(d, tile(1), 'up')).toEqual(tile(1))
  })

  it('goes from the last tile row to the first slider and back to the same column', () => {
    const s0 = moveFocus(d, tile(7), 'down')
    expect(s0).toEqual({ zone: 'sliders', index: 0, col: 1 })
    expect(moveFocus(d, s0, 'down')).toEqual({ zone: 'sliders', index: 1, col: 1 })
    expect(moveFocus(d, s0, 'up')).toEqual(tile(7))
    expect(moveFocus(d, { zone: 'sliders', index: 1, col: 1 }, 'down')).toEqual({
      zone: 'sliders',
      index: 1,
      col: 1,
    })
  })

  it('clamps to the last tile when the next row is shorter', () => {
    const seven = buildDashboard(
      snap({ toggles: snap().toggles.filter((x) => x.id !== 'idleLock') })
    )
    expect(moveFocus(seven, tile(5), 'down')).toEqual(tile(6))
  })

  it('left/right do not move off a slider', () => {
    const s: Focus = { zone: 'sliders', index: 0, col: 0 }
    expect(moveFocus(d, s, 'left')).toEqual(s)
  })

  it('clampFocus falls back to sliders, then tiles', () => {
    const noTiles: Dashboard = { tiles: [], sliders: d.sliders, cols: 1 }
    expect(clampFocus(noTiles, tile(3))).toEqual({ zone: 'sliders', index: 0, col: 0 })
    const noSliders: Dashboard = { tiles: d.tiles, sliders: [], cols: d.cols }
    expect(clampFocus(noSliders, { zone: 'sliders', index: 1, col: 1 })).toEqual(tile(7))
    expect(clampFocus(d, tile(20))).toEqual(tile(7))
  })

  it('tileRowCount rounds up', () => {
    expect(tileRowCount(8)).toBe(4)
    expect(tileRowCount(9)).toBe(5)
    expect(tileRowCount(0)).toBe(0)
  })
})

describe('menus', () => {
  it('menuRows lists only that menu’s section', () => {
    const rows = menuRows(snap(), 'wifi', t)
    expect(rows.map((r) => r.key)).toEqual(['wifi:Other', 'wifi:Nexus'])
    expect(menuRows(snap(), 'output', t).map((r) => r.key)).toEqual(['output:76', 'output:79'])
    expect(menuRows(snap(), 'power', t)).toHaveLength(3)
  })

  it('initialMenuIndex starts on the connected / active / default row', () => {
    expect(initialMenuIndex(menuRows(snap(), 'wifi', t))).toBe(1)
    expect(initialMenuIndex(menuRows(snap(), 'power', t))).toBe(1)
    expect(initialMenuIndex(menuRows(snap(), 'output', t))).toBe(1)
    expect(initialMenuIndex([])).toBe(0)
  })

  it('menuForQuery maps a lone section token to its menu', () => {
    expect(menuForQuery(parseQsQuery('@wifi'))).toBe('wifi')
    expect(menuForQuery(parseQsQuery('@audio '))).toBe('output')
    expect(menuForQuery(parseQsQuery('@bluetooth'))).toBe('bluetooth')
    expect(menuForQuery(parseQsQuery('@power'))).toBe('power')
    expect(menuForQuery(parseQsQuery('@toggles'))).toBeNull()
    expect(menuForQuery(parseQsQuery(''))).toBeNull()
  })
})
