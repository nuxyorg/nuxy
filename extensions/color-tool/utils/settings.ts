import type {
  ColorSettings,
  DefaultFormat,
  HexCase,
  PickerSetting,
  TailwindVersion,
} from '../types.ts'

export const SETTING_KEYS = ['hexCase', 'defaultFormat', 'tailwindVersion', 'picker'] as const

export const DEFAULT_SETTINGS: ColorSettings = {
  hexCase: 'lower',
  defaultFormat: 'hex',
  tailwindVersion: '4',
  picker: 'auto',
}

const HEX_CASES: HexCase[] = ['lower', 'upper']
const DEFAULT_FORMATS: DefaultFormat[] = ['hex', 'rgb', 'hsl', 'oklch']
const TAILWIND_VERSIONS: TailwindVersion[] = ['3', '4']
const PICKERS: PickerSetting[] = ['auto', 'portal', 'hyprpicker', 'grim', 'xcolor']

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  const s = String(value ?? '')
  return (allowed as string[]).includes(s) ? (s as T) : fallback
}

/** The user's settings, validated; anything unusable falls back to the default. */
export function normalizeSettings(raw: Record<string, unknown>): ColorSettings {
  return {
    hexCase: oneOf(raw.hexCase, HEX_CASES, DEFAULT_SETTINGS.hexCase),
    defaultFormat: oneOf(raw.defaultFormat, DEFAULT_FORMATS, DEFAULT_SETTINGS.defaultFormat),
    tailwindVersion: oneOf(
      raw.tailwindVersion,
      TAILWIND_VERSIONS,
      DEFAULT_SETTINGS.tailwindVersion
    ),
    picker: oneOf(raw.picker, PICKERS, DEFAULT_SETTINGS.picker),
  }
}
