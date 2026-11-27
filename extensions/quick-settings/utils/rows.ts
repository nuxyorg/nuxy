import { parseTokens, flagToken, type TokenSpec } from '@nuxyorg/core'
import type {
  AudioDevice,
  BluetoothDevice,
  PowerProfile,
  QuickSettingsSnapshot,
  SectionId,
  SectionToken,
  ToggleState,
  VpnConnection,
  WifiNetwork,
} from '../types.ts'
import { SECTION_TOKENS } from '../types.ts'
import { normalize } from './match.ts'

export const QS_TOKEN_SPEC: TokenSpec = { flags: SECTION_TOKENS, keys: [] }

/** Sections each `@token` shows. */
const TOKEN_SECTIONS: Record<SectionToken, SectionId[]> = {
  toggles: ['toggles'],
  power: ['power'],
  audio: ['output', 'input'],
  wifi: ['wifi'],
  vpn: ['vpn'],
  bluetooth: ['bluetooth'],
}

export interface QsQuery {
  text: string
  /** Section tokens present, e.g. `wifi`. Empty = all sections. */
  sections: Set<SectionToken>
}

export function parseQsQuery(query: string): QsQuery {
  const parsed = parseTokens(query, QS_TOKEN_SPEC)
  return { text: parsed.text, sections: parsed.flags as Set<SectionToken> }
}

export function sectionToken(section: SectionToken): string {
  return flagToken(section)
}

/** The `@token` that leads to a section. */
export function tokenForSection(section: SectionId): SectionToken {
  return section === 'output' || section === 'input' ? 'audio' : section
}

export type Row =
  | { key: string; section: 'toggles'; kind: 'toggle'; toggle: ToggleState }
  | { key: string; section: 'power'; kind: 'power'; profile: PowerProfile }
  | { key: string; section: 'output' | 'input'; kind: 'audio'; device: AudioDevice }
  | { key: string; section: 'wifi'; kind: 'wifi'; network: WifiNetwork }
  | { key: string; section: 'vpn'; kind: 'vpn'; vpn: VpnConnection }
  | { key: string; section: 'bluetooth'; kind: 'bluetooth'; device: BluetoothDevice }

/** Translation key (toggles, profiles) or plain name used to filter a row. */
export function rowLabelKey(row: Row): { key?: string; text?: string } {
  switch (row.kind) {
    case 'toggle':
      return { key: `toggles.${row.toggle.id}` }
    case 'power':
      return { key: `power.${row.profile.name}` }
    case 'audio':
      return { text: row.device.name }
    case 'wifi':
      return { text: row.network.ssid }
    case 'vpn':
      return { text: row.vpn.name }
    case 'bluetooth':
      return { text: row.device.name }
  }
}

/** Builds the visible rows: sections in order, restricted by tokens, filtered by free text. */
export function buildRows(
  snap: QuickSettingsSnapshot,
  query: QsQuery,
  t: (key: string) => string
): Row[] {
  const allowed = new Set<SectionId>()
  for (const token of query.sections) TOKEN_SECTIONS[token].forEach((s) => allowed.add(s))
  const show = (s: SectionId): boolean => allowed.size === 0 || allowed.has(s)

  const rows: Row[] = []
  if (show('toggles')) {
    for (const toggle of snap.toggles) {
      rows.push({ key: `toggle:${toggle.id}`, section: 'toggles', kind: 'toggle', toggle })
    }
  }
  if (show('power')) {
    for (const profile of snap.power ?? []) {
      rows.push({ key: `power:${profile.name}`, section: 'power', kind: 'power', profile })
    }
  }
  if (show('output')) {
    for (const device of snap.audio?.sinks ?? []) {
      rows.push({ key: `output:${device.id}`, section: 'output', kind: 'audio', device })
    }
  }
  if (show('input')) {
    for (const device of snap.audio?.sources ?? []) {
      rows.push({ key: `input:${device.id}`, section: 'input', kind: 'audio', device })
    }
  }
  if (show('wifi') && snap.wifi?.enabled) {
    for (const network of snap.wifi.networks) {
      rows.push({ key: `wifi:${network.ssid}`, section: 'wifi', kind: 'wifi', network })
    }
  }
  if (show('vpn')) {
    for (const vpn of snap.vpn ?? []) {
      rows.push({ key: `vpn:${vpn.uuid}`, section: 'vpn', kind: 'vpn', vpn })
    }
  }
  if (show('bluetooth') && snap.bluetooth?.powered) {
    for (const device of snap.bluetooth.devices) {
      rows.push({ key: `bluetooth:${device.mac}`, section: 'bluetooth', kind: 'bluetooth', device })
    }
  }

  const needle = normalize(query.text)
  if (!needle) return rows
  return rows.filter((row) => {
    const { key, text } = rowLabelKey(row)
    return normalize(key ? t(key) : (text ?? '')).includes(needle)
  })
}
