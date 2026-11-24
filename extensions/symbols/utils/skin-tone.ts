import type { SkinTone } from '../types.ts'

export const SKIN_TONES: readonly SkinTone[] = [
  'none',
  'light',
  'medium-light',
  'medium',
  'medium-dark',
  'dark',
]

const MODIFIER: Record<Exclude<SkinTone, 'none'>, number> = {
  light: 0x1f3fb,
  'medium-light': 0x1f3fc,
  medium: 0x1f3fd,
  'medium-dark': 0x1f3fe,
  dark: 0x1f3ff,
}

const HANDSHAKE = 0x1f91d
const ZWJ = 0x200d

/**
 * Inserts the Fitzpatrick modifier after each person (`bases`) of the sequence, replacing
 * a following VS16. In ZWJ sequences the handshake between two people keeps no tone.
 * Same algorithm as scripts/build-data.mjs, which only marks entries where it is valid.
 */
export function applyTone(char: string, tone: SkinTone, bases: Set<number>): string {
  if (tone === 'none') return char
  const list = [...char].map((c) => c.codePointAt(0)!)
  const zwj = list.includes(ZWJ)
  const out: number[] = []
  for (let i = 0; i < list.length; i++) {
    const cp = list[i]
    out.push(cp)
    if (bases.has(cp) && !(zwj && cp === HANDSHAKE)) {
      out.push(MODIFIER[tone])
      if (list[i + 1] === 0xfe0f) i++
    }
  }
  return String.fromCodePoint(...out)
}

export function stripTone(char: string): string {
  return char.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')
}

export function nextTone(tone: SkinTone): SkinTone {
  return SKIN_TONES[(SKIN_TONES.indexOf(tone) + 1) % SKIN_TONES.length]
}
