/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
/** Languages used when the `ocrLanguages` setting is empty. */
export const DEFAULT_OCR_LANGS = ['tur', 'eng']

/** Parses `tesseract --list-langs` (first line is a header). */
export function parseTesseractLangs(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^list of available languages/i.test(l))
}

/** Parses the `ocrLanguages` setting (`tur+eng`, `tur, eng`); invalid codes are dropped. */
export function parseLangSetting(value: string | null | undefined): string[] {
  const langs = String(value ?? '')
    .split(/[+,\s]+/)
    .map((l) => l.trim())
    .filter((l) => /^[A-Za-z_]+$/.test(l))
  return langs.length > 0 ? [...new Set(langs)] : [...DEFAULT_OCR_LANGS]
}

/** Wanted languages split into the installed ones (`use`) and the missing ones. */
export function resolveOcrLangs(
  installed: string[],
  wanted: string[]
): { use: string[]; missing: string[] } {
  const have = new Set(installed)
  return {
    use: wanted.filter((l) => have.has(l)),
    missing: wanted.filter((l) => !have.has(l)),
  }
}

/** `tesseract <path> - -l a+b`: text goes to stdout. */
export function buildTesseractArgs(path: string, langs: string[]): string[] {
  return [path, '-', '-l', langs.join('+')]
}

/** Arch packages that provide tesseract and the missing language data. */
export function ocrPackages(missing: string[], tesseractMissing: boolean): string[] {
  return [
    ...(tesseractMissing ? ['tesseract'] : []),
    ...missing.map((l) => `tesseract-data-${l.toLowerCase()}`),
  ]
}

/** One entry per paragraph (blank-line separated); lines inside a paragraph are joined. */
export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\f/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

export function joinParagraphs(paragraphs: string[]): string {
  return paragraphs.join('\n\n')
}
