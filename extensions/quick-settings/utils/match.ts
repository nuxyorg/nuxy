// cspell:words bildirim bildirimler dengeli ekran etme gece isigi IŞIĞI kablosuz karanlik kilidi kilit koyu mikrofon modu performans rahatsiz tasarruf tasarrufu ucak
import type { ToggleId } from '../types.ts'

/** What an omnibar query asks for. */
export type InlineIntent =
  | { kind: 'toggle'; id: ToggleId }
  | { kind: 'power'; profile: string | null }
  | { kind: 'volume'; target: 'sink' | 'source'; percent: number | null }
  | { kind: 'wifi'; arg: string }

type IntentKey =
  | { kind: 'toggle'; id: ToggleId }
  | { kind: 'power'; profile: string | null }
  | { kind: 'volume'; target: 'sink' | 'source' }
  | { kind: 'wifi' }

/** Language-independent keywords (TR + EN), already normalized. */
const KEYWORDS: Array<[IntentKey, string[]]> = [
  [{ kind: 'toggle', id: 'nightLight' }, ['gece isigi', 'gece', 'night light', 'nightlight']],
  [
    { kind: 'toggle', id: 'dnd' },
    [
      'rahatsiz etme',
      'rahatsiz',
      'dnd',
      'do not disturb',
      'bildirim',
      'bildirimler',
      'notifications',
    ],
  ],
  [
    { kind: 'toggle', id: 'darkStyle' },
    ['karanlik', 'karanlik mod', 'koyu', 'dark', 'dark mode', 'dark style'],
  ],
  [{ kind: 'toggle', id: 'idleLock' }, ['ekran kilidi', 'kilit', 'idle lock', 'lock screen']],
  [
    { kind: 'toggle', id: 'airplane' },
    ['ucak', 'ucak modu', 'airplane', 'airplane mode', 'flight mode'],
  ],
  [{ kind: 'toggle', id: 'bluetooth' }, ['bluetooth', 'bt']],
  [{ kind: 'wifi' }, ['wifi', 'wi-fi', 'wlan', 'kablosuz']],
  [{ kind: 'power', profile: null }, ['power mode', 'powermode', 'guc modu', 'power profile']],
  [{ kind: 'power', profile: 'performance' }, ['performans', 'performance']],
  [{ kind: 'power', profile: 'balanced' }, ['dengeli', 'balanced']],
  [
    { kind: 'power', profile: 'power-saver' },
    ['tasarruf', 'guc tasarrufu', 'power saver', 'saver'],
  ],
  [{ kind: 'volume', target: 'sink' }, ['ses', 'volume', 'vol', 'sound']],
  [{ kind: 'volume', target: 'source' }, ['mikrofon', 'mic', 'microphone']],
]

/** Typing a prefix of a keyword counts only from this many characters. */
const MIN_PREFIX = 3

/** Lowercase and strip diacritics (incl. Turkish dotless ı) so "IŞIĞI" ≈ "isigi". */
export function normalize(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim()
}

function parsePercent(rest: string): number | null | undefined {
  if (rest === '') return null
  const m = /^%?(\d{1,3})%?$/.exec(rest)
  if (!m) return undefined
  const n = Number(m[1])
  return n <= 100 ? n : undefined
}

function sameKey(a: InlineIntent, b: InlineIntent): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Returns the quick-settings intents a free-text omnibar query refers to. */
export function matchInline(query: string): InlineIntent[] {
  const q = normalize(query)
  if (q.length < 2) return []
  const original = query.trim().split(/\s+/)
  const intents: InlineIntent[] = []
  const push = (intent: InlineIntent): void => {
    if (!intents.some((i) => sameKey(i, intent))) intents.push(intent)
  }

  for (const [key, words] of KEYWORDS) {
    for (const kw of words) {
      let rest: string | null = null
      if (q === kw || q.startsWith(kw + ' ')) {
        rest = q.slice(kw.length).trim()
      } else if (q.length >= MIN_PREFIX && kw.startsWith(q)) {
        rest = ''
      }
      if (rest === null) continue

      if (key.kind === 'wifi') {
        const count = kw.split(' ').length
        push({ kind: 'wifi', arg: rest === '' ? '' : original.slice(count).join(' ') })
      } else if (key.kind === 'volume') {
        const percent = parsePercent(rest)
        if (percent !== undefined) push({ kind: 'volume', target: key.target, percent })
      } else if (rest === '') {
        push(key)
      }
      break
    }
  }

  // "power" alone: the generic intent already lists every profile.
  if (intents.some((i) => i.kind === 'power' && i.profile === null)) {
    return intents.filter((i) => i.kind !== 'power' || i.profile === null)
  }
  return intents
}
