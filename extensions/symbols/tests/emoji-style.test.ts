import { describe, it, expect } from 'vitest'
import {
  EMOJI_STYLES,
  emojiImageUrl,
  emojiUnified,
  isImageEmojiStyle,
  normalizeEmojiStyle,
} from '../utils/emoji-style.ts'

describe('emojiUnified', () => {
  it('joins code points as lowercase hex', () => {
    expect(emojiUnified('👍')).toBe('1f44d')
  })

  it('keeps skin-tone modifiers and ZWJ sequences', () => {
    expect(emojiUnified('👍🏻')).toBe('1f44d-1f3fb')
    expect(emojiUnified('👨‍👩‍👧')).toBe('1f468-200d-1f469-200d-1f467')
  })

  it('drops variation selectors (emoji-datasource filenames omit them)', () => {
    expect(emojiUnified('❤️')).toBe('2764')
  })
})

describe('emojiImageUrl', () => {
  it('points at the emoji-datasource pack on jsDelivr', () => {
    expect(emojiImageUrl('👍', 'apple')).toBe(
      'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/1f44d.png'
    )
    expect(emojiImageUrl('👍', 'twitter')).toContain('emoji-datasource-twitter@16.0.0')
    expect(emojiImageUrl('👍', 'google')).toContain('/img/google/64/')
    expect(emojiImageUrl('👍', 'facebook')).toContain('/img/facebook/64/')
  })

  it('returns null for native (caller renders text)', () => {
    expect(emojiImageUrl('👍', 'native')).toBeNull()
  })
})

describe('normalizeEmojiStyle', () => {
  it('accepts every known style and falls back otherwise', () => {
    for (const style of EMOJI_STYLES) {
      expect(normalizeEmojiStyle(style)).toBe(style)
    }
    expect(normalizeEmojiStyle('microsoft')).toBe('native')
    expect(normalizeEmojiStyle('')).toBe('native')
    expect(normalizeEmojiStyle(null)).toBe('native')
  })

  it('isImageEmojiStyle is false only for native', () => {
    expect(isImageEmojiStyle('native')).toBe(false)
    expect(isImageEmojiStyle('apple')).toBe(true)
  })
})
