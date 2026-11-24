import type { SkinTone, SymbolSettings } from '../types.ts'
import { normalizeEmojiStyle } from './emoji-style.ts'
import { SKIN_TONES } from './skin-tone.ts'

export const SETTING_KEYS = [
  'skinTone',
  'emojiStyle',
  'autoPaste',
  'recentCount',
  'searchLanguages',
] as const

export const DEFAULT_SETTINGS: SymbolSettings = {
  skinTone: 'none',
  emojiStyle: 'native',
  autoPaste: false,
  recentCount: 32,
  searchLanguages: 'ui',
}

export const RECENT_COUNTS = [16, 32, 64]

/** The user's settings, validated; anything unusable falls back to the default. */
export function normalizeSettings(raw: Record<string, unknown>): SymbolSettings {
  const tone = String(raw.skinTone ?? '')
  const count = Number(raw.recentCount)
  return {
    skinTone: (SKIN_TONES as readonly string[]).includes(tone)
      ? (tone as SkinTone)
      : DEFAULT_SETTINGS.skinTone,
    emojiStyle: normalizeEmojiStyle(raw.emojiStyle),
    autoPaste: raw.autoPaste === true,
    recentCount: RECENT_COUNTS.includes(count) ? count : DEFAULT_SETTINGS.recentCount,
    searchLanguages: raw.searchLanguages === 'all' ? 'all' : DEFAULT_SETTINGS.searchLanguages,
  }
}
