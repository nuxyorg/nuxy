// cspell:words sembol semboller
/** Omnibar prefixes that open a symbol search, in English, Turkish and Japanese. */
const ACTIVATION = /^(?:sym|symbol|symbols|emoji|sembol|semboller|記号|絵文字)\s+(\S.*)$/iu
const SHORTCODE = /^:([\p{L}\p{N}_+-]{2,})(:?)$/u

export interface ProviderQuery {
  /** The query for the tool (and for the search). */
  query: string
  /** A closed shortcode (`:tada:`). */
  exact: boolean
}

/** `:smile`, `:tada:`, `sym arrow`, `emoji @food pizza`; null for everything else. */
export function parseProviderQuery(text: string): ProviderQuery | null {
  const t = text.trim()
  const code = SHORTCODE.exec(t)
  if (code) return { query: t, exact: code[2] === ':' }
  const words = ACTIVATION.exec(t)
  if (words) return { query: words[1].trim(), exact: false }
  return null
}
