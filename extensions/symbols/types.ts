import type { EmojiStyle } from './utils/emoji-style.ts'

export type { EmojiStyle }
export type Lang = 'en' | 'tr' | 'ja'

export type CategoryId =
  | 'smileys'
  | 'people'
  | 'nature'
  | 'food'
  | 'travel'
  | 'activities'
  | 'objects'
  | 'symbols'
  | 'flags'
  | 'arrows'
  | 'math'
  | 'currency'
  | 'typography'
  | 'keyboard'
  | 'box'
  | 'greek'
  | 'super'
  | 'roman'

/** `@emoji` (every emoji) or one category. */
export type FilterId = 'emoji' | CategoryId

export type SkinTone = 'none' | 'light' | 'medium-light' | 'medium' | 'medium-dark' | 'dark'

export interface SymbolSettings {
  skinTone: SkinTone
  /** System font, or a vendor pack (Apple / Google / Twitter / Facebook). */
  emojiStyle: EmojiStyle
  autoPaste: boolean
  recentCount: number
  /** `ui`: the UI language and English; `all`: English, Turkish and Japanese. */
  searchLanguages: 'ui' | 'all'
}

// ── Generated data (data/*.ts) ────────────────────────────────────────────────

/** `[char, category indexes, flags (1 emoji, 2 skin tone), Unicode name, shortcodes]` */
export type RawEntry = [string, number[], number, string, string]

export interface RawBase {
  cats: string[]
  /** Code points that take a skin-tone modifier. */
  bases: number[]
  popular: string[]
  e: RawEntry[]
}

/** `char → [name (may be empty), ...keywords]` */
export type RawNames = Record<string, string[]>

// ── Parsed data ───────────────────────────────────────────────────────────────

export interface LangNames {
  name: string
  keywords: string[]
}

export interface SymbolEntry {
  char: string
  cats: CategoryId[]
  emoji: boolean
  /** Takes a skin tone. */
  tone: boolean
  /** Unicode name of a single code point (`CHECK MARK`); empty for sequences. */
  uname: string
  codes: string[]
  /** Position in Unicode's emoji ordering, then symbols by category. */
  order: number
  names: Partial<Record<Lang, LangNames>>
}

export interface SymbolDb {
  version: string
  entries: SymbolEntry[]
  /** By character, also without variation selectors. */
  byChar: Map<string, SymbolEntry>
  popular: string[]
  modifierBases: Set<number>
}

// ── IPC ───────────────────────────────────────────────────────────────────────

export type ItemSection = 'favourite' | 'recent' | 'popular' | 'result' | 'identify'

export interface SymbolItem {
  /** What Enter copies (with the skin tone applied). */
  char: string
  /** The character without a skin tone. */
  base: string
  /** Name in the UI language, falling back to English and the Unicode name. */
  name: string
  uname: string
  codes: string[]
  emoji: boolean
  tone: boolean
  favourite: boolean
  section: ItemSection
  /** Short label shown instead of an invisible character (`NBSP`). */
  label: string | null
  /** Preferred HTML entity name, without `&` and `;`. */
  entity: string | null
}

export type FormId =
  | 'char'
  | 'codepoint'
  | 'html'
  | 'htmlHex'
  | 'css'
  | 'js'
  | 'json'
  | 'python'
  | 'utf8'
  | 'utf16'

export interface EscapeForm {
  id: FormId
  value: string
}

export interface LooksLike {
  char: string
  hex: string
  name: string
}

export interface CodepointInfo {
  cp: number
  /** `U+2013` */
  hex: string
  char: string
  /** Unicode name, or `<block> U+XXXX` when the table has none. */
  name: string
  /** General category (`Pd`). */
  category: string
  block: string
  script: string
  invisible: boolean
  label: string | null
  looksLike: LooksLike | null
}

export type GraphemeKind =
  | 'char'
  | 'zwj'
  | 'flag'
  | 'tag'
  | 'keycap'
  | 'modifier'
  | 'variation'
  | 'sequence'

export interface IdentifyGrapheme {
  text: string
  kind: GraphemeKind
  /** CLDR name in the UI language, when the grapheme is in the data. */
  name: string | null
  codepoints: CodepointInfo[]
  invisible: boolean
  confusable: boolean
  forms: EscapeForm[]
}

/** Sidebar row: a data filter, or favourites / recents from storage. */
export type BrowseSectionId = 'favourites' | 'recents' | FilterId

export interface CategoryInfo {
  id: BrowseSectionId
  /** How many characters the section holds. */
  count: number
  /** Glyph shown next to the label (first emoji of the category, or a stand-in). */
  icon: string
}

export interface SearchResponse {
  mode: 'browse' | 'search' | 'identify' | 'badFilter'
  filter: FilterId | null
  items: SymbolItem[]
  /** Identify mode: one entry per item. */
  identify: IdentifyGrapheme[]
  /** More results than the limit. */
  truncated: boolean
  /** Category sidebar (browse and search). Empty in identify mode. */
  categories: CategoryInfo[]
}

export interface StoredSymbols {
  recents: string[]
  favourites: string[]
}

export type PasteMethod = 'wtype' | 'ydotool' | 'xdotool' | 'osascript'

/** Why pasting cannot work (when no method succeeds). */
export type PasteBlocker = 'gnome-wayland' | 'no-display' | 'platform' | 'missing-tool'

export interface PastePlan {
  methods: PasteMethod[]
  blocker: PasteBlocker
}

export type PasteResult =
  | { status: 'ok'; method: PasteMethod }
  | { status: 'unsupported'; blocker: PasteBlocker }
  | { status: 'failed' }

export interface ProviderItem {
  id: string
  title: string
  subtitle?: string
  icon: string
  confidence: number
  openTool?: string
  toolQuery?: string
  execute?: { channel: string; payload: unknown }
}

/** `t(key, vars, count)`, as `core.i18n.t` and the frontend translator. */
export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
  count?: number
) => string
