// Helpers for token-usage.test.ts: which component sources are live, and the
// CSS declarations inside them. No Node built-ins: this folder ships with the
// extension, and the loader rejects extensions that import them.

/** `dir/../x/./y` → `x/y` for POSIX-style absolute paths. */
function normalize(p: string): string {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return `/${out.join('/')}`
}

const dirOf = (file: string): string => file.slice(0, file.lastIndexOf('/'))

export interface Declaration {
  property: string
  value: string
  /** 1-based line of the property name. */
  line: number
}

/** `property: value` pairs in CSS (or a TS file with css`` blocks). */
export function findDeclarations(text: string): Declaration[] {
  const out: Declaration[] = []
  const re = /(^|[{;\s])([a-z-]+)\s*:\s*([^;{}]+?)\s*(?=[;}])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length
    out.push({
      property: m[2],
      value: m[3],
      line: text.slice(0, start).split('\n').length,
    })
  }
  return out
}

/**
 * Non-test `.ts` files plus the `.css` files some `.ts` file imports
 * (`import './index.css'`). CSS nothing imports is dead and not shipped.
 */
export function liveSourceFiles(paths: string[], read: (p: string) => string): string[] {
  const ts = paths.filter((p) => p.endsWith('.ts') && !p.endsWith('.test.ts'))
  const imported = new Set<string>()
  for (const file of ts) {
    for (const m of read(file).matchAll(/import\s+'(\.{1,2}\/[^']+\.css)'/g)) {
      imported.add(normalize(`${dirOf(file)}/${m[1]}`))
    }
  }
  return [...ts, ...paths.filter((p) => p.endsWith('.css') && imported.has(normalize(p)))]
}
