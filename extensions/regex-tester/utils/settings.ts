// cspell:words dgimsuvy
import {
  CODE_LANGUAGES,
  FLAVOURS,
  type CodeLanguage,
  type Flavour,
  type RegexSettings,
} from '../types.ts'

export const SETTING_KEYS = ['defaultFlags', 'timeoutMs', 'defaultFlavour', 'codeLanguage'] as const

export const DEFAULT_SETTINGS: RegexSettings = {
  defaultFlags: 'gm',
  timeoutMs: 200,
  defaultFlavour: 'js',
  codeLanguage: 'js',
}

export const TIMEOUTS = [100, 200, 500, 1000]

/** The user's settings, validated; anything unusable falls back to the default. */
export function normalizeSettings(raw: Record<string, unknown>): RegexSettings {
  const flags = typeof raw.defaultFlags === 'string' ? raw.defaultFlags.trim() : ''
  const validFlags =
    typeof raw.defaultFlags === 'string' &&
    /^[dgimsuvy]*$/.test(flags) &&
    new Set(flags).size === flags.length
  const timeout = Number(raw.timeoutMs)
  const flavour = String(raw.defaultFlavour ?? '')
  const lang = String(raw.codeLanguage ?? '')
  return {
    defaultFlags: validFlags ? flags : DEFAULT_SETTINGS.defaultFlags,
    timeoutMs: TIMEOUTS.includes(timeout) ? timeout : DEFAULT_SETTINGS.timeoutMs,
    defaultFlavour: (FLAVOURS as string[]).includes(flavour)
      ? (flavour as Flavour)
      : DEFAULT_SETTINGS.defaultFlavour,
    codeLanguage: (CODE_LANGUAGES as string[]).includes(lang)
      ? (lang as CodeLanguage)
      : DEFAULT_SETTINGS.codeLanguage,
  }
}
