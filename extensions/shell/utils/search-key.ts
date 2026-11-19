/**
 * Case- and diacritic-insensitive search key. Plain `toLowerCase()` turns "İ" into
 * "i" + U+0307, so "indirme" never matched "İndirme"; dotless ı folds to i as well.
 */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
}
