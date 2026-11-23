import type { DevSettings, JsonIndent } from '../types.ts'

export const SETTING_KEYS = [
  'jsonIndent',
  'extraTimezones',
  'passwordLength',
  'passwordSymbols',
  'inlineAnswers',
] as const

export const DEFAULT_SETTINGS: DevSettings = {
  jsonIndent: '2',
  extraTimezones: ['UTC'],
  passwordLength: 24,
  passwordSymbols: true,
  inlineAnswers: true,
}

const INDENTS: JsonIndent[] = ['2', '4', 'tab']
const PASSWORD_LENGTHS = [16, 20, 24, 32, 48, 64]
const MAX_ZONES = 6

/** The canonical IANA name of `zone`, or null when the runtime does not know it. */
export function canonicalZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/** The user's settings, validated; anything unusable falls back to the default. */
export function normalizeSettings(raw: Record<string, unknown>): DevSettings {
  const indent = String(raw.jsonIndent ?? '')
  const length = Number(raw.passwordLength)
  const zones: string[] = []
  if (typeof raw.extraTimezones === 'string') {
    for (const part of raw.extraTimezones.split(',')) {
      const zone = part.trim() ? canonicalZone(part.trim()) : null
      if (zone && !zones.includes(zone) && zones.length < MAX_ZONES) zones.push(zone)
    }
  }
  return {
    jsonIndent: (INDENTS as string[]).includes(indent)
      ? (indent as JsonIndent)
      : DEFAULT_SETTINGS.jsonIndent,
    extraTimezones:
      typeof raw.extraTimezones === 'string' ? zones : [...DEFAULT_SETTINGS.extraTimezones],
    passwordLength: PASSWORD_LENGTHS.includes(length) ? length : DEFAULT_SETTINGS.passwordLength,
    passwordSymbols: typeof raw.passwordSymbols === 'boolean' ? raw.passwordSymbols : true,
    inlineAnswers: typeof raw.inlineAnswers === 'boolean' ? raw.inlineAnswers : true,
  }
}
