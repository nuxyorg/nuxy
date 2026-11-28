/* cspell:disable -- Turkish/English number words. */
/**
 * Spelled-out numbers → digits before the text reaches the model: a 1.7B
 * model reads "yedi kere on beş" as 7*5, but "7 kere 15" right. Turkish and
 * English cardinals (also written together: "onbeş", "twenty-five"), plus
 * Turkish "buçuk" (+0.5). Everything else in the text is kept as typed.
 */

type Kind = 'unit' | 'ten' | 'hundred' | 'scale' | 'half'

interface NumberWord {
  value: number
  kind: Kind
}

const TR: Record<string, NumberWord> = {}
const EN: Record<string, NumberWord> = {}

function add(table: Record<string, NumberWord>, kind: Kind, words: string, values: number[]) {
  words.split(' ').forEach((w, i) => (table[w] = { value: values[i]!, kind }))
}

add(TR, 'unit', 'bir iki üç dört beş altı yedi sekiz dokuz', [1, 2, 3, 4, 5, 6, 7, 8, 9])
add(
  TR,
  'ten',
  'on yirmi otuz kırk elli altmış yetmiş seksen doksan',
  [10, 20, 30, 40, 50, 60, 70, 80, 90]
)
add(TR, 'hundred', 'yüz', [100])
add(TR, 'scale', 'bin milyon milyar', [1e3, 1e6, 1e9])
add(TR, 'half', 'buçuk', [0.5])
add(EN, 'unit', 'one two three four five six seven eight nine', [1, 2, 3, 4, 5, 6, 7, 8, 9])
// 10–19 and the tens fill the tens and units slots alike: both take a slot with no tens yet.
add(
  EN,
  'ten',
  'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety',
  [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 30, 40, 50, 60, 70, 80, 90]
)
add(EN, 'hundred', 'hundred', [100])
add(EN, 'scale', 'thousand million billion', [1e3, 1e6, 1e9])

/**
 * Words next to which a lone "on" is the Turkish ten, not the English
 * preposition ("on dakika", "kere on", "beş on").
 */
const TR_CONTEXT = new Set(
  'kere çarpı artı eksi bölü yüzde dakika dk saniye sn saat gün hafta ay yıl lira tl dolar euro avro kilo kg gram metre km derece kişi tane'.split(
    ' '
  )
)

/** A Turkish word written as several number words: "onbeş" → on + beş. */
function splitJoined(word: string): NumberWord[] | null {
  if (!word) return []
  for (let end = word.length; end > 0; end--) {
    const head = TR[word.slice(0, end)]
    if (!head) continue
    const tail = splitJoined(word.slice(end))
    if (tail) return [head, ...tail]
  }
  return null
}

/** The number words a single word stands for, or null when it is not one. */
function lookup(word: string): NumberWord[] | null {
  const tr = word.toLocaleLowerCase('tr')
  const en = word.toLocaleLowerCase('en')
  const direct = TR[tr] ?? EN[en]
  if (direct) return [direct]
  if (en.includes('-')) {
    const parts = en.split('-').map((p) => EN[p])
    return parts.every(Boolean) ? (parts as NumberWord[]) : null
  }
  const joined = splitJoined(tr)
  return joined && joined.length > 1 ? joined : null
}

class Accumulator {
  total = 0
  group = 0
  half = 0
  last: Kind | null = null
  lastScale = Infinity

  accepts(w: NumberWord): boolean {
    if (this.half) return false
    switch (w.kind) {
      case 'unit':
        return this.group % 10 === 0 && this.last !== 'unit'
      case 'ten':
        return this.group % 100 === 0 && this.last !== 'ten' && this.last !== 'unit'
      case 'hundred':
        return this.group < 10 && this.last !== 'hundred'
      case 'scale':
        return w.value < this.lastScale && this.last !== 'scale'
      case 'half':
        return this.last !== null
    }
  }

  push(w: NumberWord): void {
    switch (w.kind) {
      case 'unit':
      case 'ten':
        this.group += w.value
        break
      case 'hundred':
        this.group = (this.group || 1) * 100
        break
      case 'scale':
        this.total += (this.group || 1) * w.value
        this.group = 0
        this.lastScale = w.value
        break
      case 'half':
        this.half = w.value
        break
    }
    this.last = w.kind
  }

  get value(): number {
    return this.total + this.group + this.half
  }
}

interface Token {
  /** Letters (and inner hyphens) of a word; '' for whitespace. */
  word: string
  /** What follows the letters in the same token ("?", ",", "'e"). */
  rest: string
  raw: string
}

function tokenize(text: string): Token[] {
  return text
    .split(/(\s+)/)
    .filter((t) => t !== '')
    .map((raw) => {
      if (/^\s/.test(raw)) return { word: '', rest: '', raw }
      const m = /^(\p{L}+(?:-\p{L}+)*)(.*)$/u.exec(raw)
      return m ? { word: m[1]!, rest: m[2]!, raw } : { word: '', rest: raw, raw }
    })
}

function isNumberish(token: Token | undefined, converted: boolean): boolean {
  if (!token) return false
  if (converted || /^\d/.test(token.raw)) return true
  return TR_CONTEXT.has(token.word.toLocaleLowerCase('tr'))
}

export function numbersToDigits(text: string): string {
  const tokens = tokenize(text)
  const out: string[] = []
  let prevWord: Token | undefined
  let prevConverted = false

  for (let i = 0; i < tokens.length; ) {
    const start = tokens[i]!
    const first = start.word ? lookup(start.word) : null
    if (!first || !canTake(new Accumulator(), first)) {
      out.push(start.raw)
      if (start.word || start.rest) {
        prevWord = start
        prevConverted = false
      }
      i++
      continue
    }

    // Take as many following words as still form one number.
    const acc = new Accumulator()
    let end = i // index of the last word in the number
    let j = i
    let words = first
    for (;;) {
      for (const w of words) acc.push(w)
      end = j
      if (tokens[j]!.rest) break
      // Next word, across one whitespace token; "and" joins English numbers.
      let next = j + 2
      if (tokens[j + 1]?.word !== '' || !tokens[next]?.word) break
      if (tokens[next]!.word.toLowerCase() === 'and' && !tokens[next]!.rest) next += 2
      const nextWords = tokens[next]?.word ? lookup(tokens[next]!.word) : null
      if (!nextWords || !canTake(acc, nextWords)) break
      words = nextWords
      j = next
    }

    const span = tokens.slice(i, end + 1)
    const lone = span.length === 1 && start.word.toLocaleLowerCase('tr') === 'on'
    const nextWord = tokens.slice(end + 1).find((t) => t.word || t.rest)
    if (
      lone &&
      !start.rest.trim() &&
      !isNumberish(prevWord, prevConverted) &&
      !isNumberish(nextWord, false)
    ) {
      out.push(start.raw)
      prevWord = start
      prevConverted = false
      i++
      continue
    }
    out.push(String(acc.value) + tokens[end]!.rest)
    prevWord = tokens[end]
    prevConverted = true
    i = end + 1
  }
  return out.join('')
}

/** Whether every word of a (possibly joined) word fits after what is collected so far. */
function canTake(acc: Accumulator, words: NumberWord[]): boolean {
  const probe = Object.assign(new Accumulator(), acc)
  return words.every((w) => probe.accepts(w) && (probe.push(w), true))
}
