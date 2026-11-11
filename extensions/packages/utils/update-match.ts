// cspell:words guncelle guncelleme guncellemeler güncelle GÜNCELLE sistem yukselt
import type { UpdateKind } from '../types.ts'

/** Any of these offers every update kind (system, firmware, Flatpak). */
const GENERIC = [
  'update',
  'updates',
  'upgrade',
  'guncelle',
  'guncelleme',
  'guncellemeler',
  'yukselt',
  'sistem guncelle',
  'system update',
  'update system',
]

/** Language-independent keywords that pick a single kind. */
const SPECIFIC: Record<Exclude<UpdateKind, 'system'>, string[]> = {
  firmware: ['firmware', 'fwupd', 'fwupdmgr', 'bios'],
  flatpak: ['flatpak'],
}

const ALL: UpdateKind[] = ['system', 'firmware', 'flatpak']
const MIN_QUERY_LENGTH = 3

/** Lowercase and strip diacritics (incl. Turkish dotless ı) so "GÜNCELLE" ≈ "guncelle". */
function normalize(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * `query` is a prefix of the keyword, or the keyword followed by more words. A phrase
 * ("sistem güncelle") only matches once the query reaches its second word, so a bare
 * "sistem" stays with the providers it belongs to (e.g. Power).
 */
function matches(query: string, keyword: string): boolean {
  if (query.startsWith(`${keyword} `) || query === keyword) return true
  if (keyword.includes(' ') && !query.includes(' ')) return false
  return keyword.startsWith(query)
}

/** The update kinds a free-text omnibar query refers to, in canonical order. */
export function matchUpdateKinds(query: string): UpdateKind[] {
  const q = normalize(query)
  if (q.length < MIN_QUERY_LENGTH) return []
  if (GENERIC.some((k) => matches(q, k))) return [...ALL]
  return ALL.filter((kind) => kind !== 'system' && SPECIFIC[kind].some((k) => matches(q, k)))
}
