import type { SectionId, ToggleId } from '../types.ts'

export const TOGGLE_ICONS: Record<ToggleId, string> = {
  wifi: 'wifi',
  bluetooth: 'bluetooth',
  airplane: 'plane',
  nightLight: 'sunset',
  dnd: 'bell-off',
  darkStyle: 'contrast',
  idleLock: 'lock',
}

export const SECTION_ICONS: Record<SectionId, string> = {
  toggles: 'settings',
  power: 'gauge',
  output: 'volume',
  input: 'mic',
  wifi: 'wifi',
  vpn: 'globe',
  bluetooth: 'bluetooth',
}
