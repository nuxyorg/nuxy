// cspell:words Gece isig ışığı
import { describe, it, expect } from 'vitest'
import { buildRows, parseQsQuery, sectionToken, QS_TOKEN_SPEC } from '../utils/rows.ts'
import { applyToken } from '@nuxyorg/core'
import type { QuickSettingsSnapshot } from '../types.ts'

const snapshot: QuickSettingsSnapshot = {
  toggles: [
    { id: 'wifi', on: true },
    { id: 'bluetooth', on: true },
    { id: 'nightLight', on: false },
  ],
  power: [
    { name: 'power-saver', active: false, degraded: null },
    { name: 'performance', active: true, degraded: null },
  ],
  audio: {
    sinks: [{ id: 79, name: 'TestPods', volume: 0.42, muted: false, isDefault: true }],
    sources: [{ id: 34, name: 'PodMic', volume: 0.8, muted: false, isDefault: true }],
  },
  wifi: {
    device: 'wlan0',
    enabled: true,
    known: ['Nexus'],
    networks: [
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
  bluetooth: {
    powered: true,
    devices: [
      {
        mac: '00:11:22:33:44:01',
        name: 'TestPods',
        connected: true,
        paired: true,
        trusted: true,
        battery: null,
        icon: null,
      },
    ],
  },
  missing: [],
}

const label = (key: string): string => key

describe('rows', () => {
  it('builds all sections in order', () => {
    const rows = buildRows(snapshot, parseQsQuery(''), label)
    expect(rows.map((r) => r.section)).toEqual([
      'toggles',
      'toggles',
      'toggles',
      'power',
      'power',
      'output',
      'input',
      'wifi',
      'bluetooth',
    ])
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('section tokens restrict to their sections', () => {
    expect(buildRows(snapshot, parseQsQuery('@audio'), label).map((r) => r.section)).toEqual([
      'output',
      'input',
    ])
    expect(
      buildRows(snapshot, parseQsQuery('@wifi @bluetooth'), label).map((r) => r.section)
    ).toEqual(['wifi', 'bluetooth'])
  })

  it('free text filters by label, diacritic-insensitive', () => {
    const rows = buildRows(snapshot, parseQsQuery('testp'), label)
    expect(rows.map((r) => r.key)).toEqual(['output:79', 'bluetooth:00:11:22:33:44:01'])
    const localized = (key: string): string => (key === 'toggles.nightLight' ? 'Gece ışığı' : key)
    expect(buildRows(snapshot, parseQsQuery('isig'), localized).map((r) => r.key)).toEqual([
      'toggle:nightLight',
    ])
  })

  it('hides network and device rows while the radio is off', () => {
    const off = {
      ...snapshot,
      wifi: { ...snapshot.wifi!, enabled: false },
      bluetooth: { ...snapshot.bluetooth!, powered: false },
    }
    const sections = buildRows(off, parseQsQuery(''), label).map((r) => r.section)
    expect(sections).not.toContain('wifi')
    expect(sections).not.toContain('bluetooth')
  })

  it('token helpers work with the core token language', () => {
    expect(sectionToken('wifi')).toBe('@wifi')
    expect(applyToken('', '@audio', QS_TOKEN_SPEC)).toBe('@audio')
    expect(parseQsQuery('@power perf').text).toBe('perf')
    expect([...parseQsQuery('@power perf').sections]).toEqual(['power'])
  })
})
