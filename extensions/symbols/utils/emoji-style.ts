/** Vendor emoji art shown in the grid/detail when not using the system font. */
export type EmojiStyle = 'native' | 'apple' | 'google' | 'twitter' | 'facebook'

export const EMOJI_STYLES: readonly EmojiStyle[] = [
  'native',
  'apple',
  'google',
  'twitter',
  'facebook',
]

const DATASOURCE_VERSION = '16.0.0'

const PACK: Record<Exclude<EmojiStyle, 'native'>, string> = {
  apple: 'apple',
  google: 'google',
  twitter: 'twitter',
  facebook: 'facebook',
}

const VS16 = 0xfe0f

/** emoji-datasource filename stem: lowercase hex, `-`-joined, no VS16. */
export function emojiUnified(char: string): string {
  return [...char]
    .map((c) => c.codePointAt(0)!)
    .filter((cp) => cp !== VS16)
    .map((cp) => cp.toString(16))
    .join('-')
}

export function isImageEmojiStyle(style: EmojiStyle): boolean {
  return style !== 'native'
}

/** PNG URL for a vendor pack, or `null` when the system glyph should be used. */
export function emojiImageUrl(char: string, style: EmojiStyle): string | null {
  if (style === 'native') return null
  const folder = PACK[style]
  const unified = emojiUnified(char)
  return `https://cdn.jsdelivr.net/npm/emoji-datasource-${folder}@${DATASOURCE_VERSION}/img/${folder}/64/${unified}.png`
}

export function normalizeEmojiStyle(raw: unknown): EmojiStyle {
  const value = String(raw ?? '')
  return (EMOJI_STYLES as readonly string[]).includes(value) ? (value as EmojiStyle) : 'native'
}
