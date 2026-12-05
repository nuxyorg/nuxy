import type { Entry } from '../types.ts'

/**
 * Quotes one argument for `keepassxc-cli open`'s own line parser (no shell is involved):
 * double quotes, with `\` and `"` escaped. A line break would end the command and start
 * another one, so it is refused.
 */
export function quoteArg(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('Line breaks are not allowed in a cli argument')
  return `"${value.replace(/[\\"]/g, '\\$&')}"`
}

/** `ls -R -f` prints full paths, one per line; groups end with `/`. */
export function parseEntryList(output: string): Entry[] {
  const entries: Entry[] = []
  for (const line of output.split('\n')) {
    if (!line || line.endsWith('/')) continue
    const cut = line.lastIndexOf('/')
    entries.push({
      path: line,
      title: cut >= 0 ? line.slice(cut + 1) : line,
      group: cut >= 0 ? line.slice(0, cut) : '',
    })
  }
  return entries
}

// cspell:words İrket şİrket
/** Case folding that treats Turkish İ/ı as i, so `şİrket`, `WORK` and `github` all match. */
function fold(text: string): string {
  return text.toLocaleLowerCase('en').replace(/̇/g, '').replace(/ı/g, 'i')
}

const byTitle = (a: Entry, b: Entry) => a.title.localeCompare(b.title, 'tr')

/** Lower is better: title prefix, then a word in the title, then anywhere in the title, then group. */
function wordScore(word: string, title: string, group: string): number | null {
  if (title.startsWith(word)) return 0
  if (title.includes(` ${word}`)) return 1
  if (title.includes(word)) return 2
  if (group.includes(word)) return 3
  return null
}

/** Every word of the query must match the title or group; best matches first. */
export function filterEntries(entries: Entry[], query: string): Entry[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...entries].sort(byTitle)
  const scored: Array<{ entry: Entry; score: number }> = []
  for (const entry of entries) {
    const title = fold(entry.title)
    const group = fold(entry.group)
    let score = 0
    let matched = true
    for (const word of words) {
      const s = wordScore(word, title, group)
      if (s === null) {
        matched = false
        break
      }
      score += s
    }
    if (matched) scored.push({ entry, score })
  }
  return scored.sort((a, b) => a.score - b.score || byTitle(a.entry, b.entry)).map((s) => s.entry)
}
