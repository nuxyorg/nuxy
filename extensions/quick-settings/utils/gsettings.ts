import type { GsettingsToggleId } from '../types.ts'

export interface GsettingsToggle {
  schema: string
  key: string
  /** Value written for "on" / "off" (GVariant text accepted by `gsettings set`). */
  on: string
  off: string
  /** Whether a raw `gsettings get` value means "on". */
  isOn: (value: string) => boolean
}

export const GSETTINGS_TOGGLES: Record<GsettingsToggleId, GsettingsToggle> = {
  nightLight: {
    schema: 'org.gnome.settings-daemon.plugins.color',
    key: 'night-light-enabled',
    on: 'true',
    off: 'false',
    isOn: (v) => v === 'true',
  },
  // Do not disturb is GNOME's "show banners" switched off.
  dnd: {
    schema: 'org.gnome.desktop.notifications',
    key: 'show-banners',
    on: 'false',
    off: 'true',
    isOn: (v) => v === 'false',
  },
  darkStyle: {
    schema: 'org.gnome.desktop.interface',
    key: 'color-scheme',
    on: 'prefer-dark',
    off: 'default',
    isOn: (v) => v === "'prefer-dark'" || v === 'prefer-dark',
  },
  idleLock: {
    schema: 'org.gnome.desktop.screensaver',
    key: 'lock-enabled',
    on: 'true',
    off: 'false',
    isOn: (v) => v === 'true',
  },
}

export const GSETTINGS_TOGGLE_IDS = Object.keys(GSETTINGS_TOGGLES) as GsettingsToggleId[]

export function isGsettingsToggle(id: string): id is GsettingsToggleId {
  return id in GSETTINGS_TOGGLES
}

export function gsettingsIsOn(id: GsettingsToggleId, output: string): boolean {
  return GSETTINGS_TOGGLES[id].isOn(output.trim())
}

export function gsettingsGetArgs(id: GsettingsToggleId): string[] {
  const { schema, key } = GSETTINGS_TOGGLES[id]
  return ['get', schema, key]
}

export function gsettingsSetArgs(id: GsettingsToggleId, on: boolean): string[] {
  const t = GSETTINGS_TOGGLES[id]
  return ['set', t.schema, t.key, on ? t.on : t.off]
}
