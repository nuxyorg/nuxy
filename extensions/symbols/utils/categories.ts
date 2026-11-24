import type { BrowseSectionId, CategoryId, FilterId } from '../types.ts'

/** Same order as `CATEGORIES` in scripts/build-data.mjs: the data stores indexes into it. */
export const CATEGORY_IDS: readonly CategoryId[] = [
  'smileys',
  'people',
  'nature',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
  'arrows',
  'math',
  'currency',
  'typography',
  'keyboard',
  'box',
  'greek',
  'super',
  'roman',
]

/** Emoji groups first (Unicode emoji-test order), then symbol groups. */
export const EMOJI_CATEGORY_IDS: readonly CategoryId[] = [
  'smileys',
  'people',
  'nature',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
]

export const FILTER_IDS: readonly FilterId[] = ['emoji', ...CATEGORY_IDS]

/** Sidebar glyph for each section (matches the old emoji-picker categories where possible). */
export const SECTION_ICONS: Record<BrowseSectionId, string> = {
  favourites: '⭐',
  recents: '🕐',
  emoji: '😀',
  smileys: '😀',
  people: '👋',
  nature: '🐻',
  food: '🍕',
  travel: '✈️',
  activities: '⚽',
  objects: '💡',
  symbols: '❤️',
  flags: '🏳️',
  arrows: '→',
  math: '∑',
  currency: '€',
  typography: '—',
  keyboard: '⌘',
  box: '▢',
  greek: 'α',
  super: '²',
  roman: 'Ⅻ',
}

/** Default category when the tool opens with an empty query. */
export const DEFAULT_BROWSE_SECTION: BrowseSectionId = 'smileys'
