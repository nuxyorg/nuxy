/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
export type ImageAction = 'ocr' | 'lens' | 'copy' | 'save' | 'ask'

/** Always-present actions, in their default order. */
export const DEFAULT_ORDER: ImageAction[] = ['ocr', 'lens', 'copy', 'save']

/** Language-independent keywords, so Turkish words work with the UI in English. */
const KEYWORDS: Record<ImageAction, string[]> = {
  ocr: ['ocr', 'metin', 'text', 'yazi', 'oku', 'extract'],
  lens: ['lens', 'google', 'search', 'ara'],
  copy: ['kopyala', 'copy'],
  save: ['kaydet', 'save'],
  ask: ['sor', 'ask', 'ai', 'ollama'],
}

const MIN_WORD = 2

function normalize(text: string): string {
  return text.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i')
}

function matchWord(word: string): ImageAction | null {
  const w = normalize(word)
  if (w.length < MIN_WORD) return null
  for (const action of Object.keys(KEYWORDS) as ImageAction[]) {
    if (KEYWORDS[action].some((k) => k.startsWith(w))) return action
  }
  return null
}

export interface RankedActions {
  order: ImageAction[]
  /** The action named by the first word, if any. */
  matched: ImageAction | null
  /** Typed text without the keyword (the question for `ask`). */
  rest: string
}

/**
 * Orders the image actions by the omnibar text: a leading keyword (`ocr`,
 * `lens`, `kaydet`/`save`, `kopyala`/`copy`, `sor`/`ask`) moves its action to
 * the top. `ask` only appears when named, since Ollama has its own item.
 */
export function rankImageActions(text: string): RankedActions {
  const trimmed = text.trim()
  const [first = '', ...others] = trimmed.split(/\s+/)
  const matched = first ? matchWord(first) : null
  if (!matched) return { order: [...DEFAULT_ORDER], matched: null, rest: trimmed }
  return {
    order: [matched, ...DEFAULT_ORDER.filter((a) => a !== matched)],
    matched,
    rest: others.join(' '),
  }
}
