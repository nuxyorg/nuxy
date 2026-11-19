import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import { baseRootTokens } from './token-fallbacks.ts'
import { findDeclarations, liveSourceFiles } from './token-usage.ts'

const SRC = join(__dirname, '..')
const COMPONENTS = join(SRC, 'components')
const EXTENSIONS = resolve(SRC, '../..')
const BASE_CSS = readFileSync(join(__dirname, 'base.css'), 'utf8')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const live = liveSourceFiles(walk(SRC), (p) => readFileSync(p, 'utf8')).filter((p) =>
  p.startsWith(COMPONENTS)
)

/**
 * Legitimate direct uses of --syntax-operator, path relative to components/.
 * Each needs a reason; everything else uses --control-accent.
 */
const OPERATOR_ALLOW: Record<string, string> = {
  // Syntax highlighting: the operator token color *is* --syntax-operator.
  'Code/nuxy-code-block.ts': 'syntax highlighting of operators',
  'Code/index.css': 'syntax highlighting of operators (markdown code)',
  // A named hue, not the accent: variant="blue" must stay blue in every theme.
  'Tag/nuxy-tag.ts': 'variant="blue" named hue',
}

describe('findDeclarations', () => {
  it('finds property: value pairs in CSS text, including multi-line values', () => {
    expect(
      findDeclarations('a { color: var(--x); border-color: red;\n  box-shadow: 0 0\n 1px blue; }')
    ).toEqual([
      { property: 'color', value: 'var(--x)', line: 1 },
      { property: 'border-color', value: 'red', line: 1 },
      { property: 'box-shadow', value: '0 0\n 1px blue', line: 2 },
    ])
  })

  it('ignores selectors with pseudo-classes', () => {
    expect(findDeclarations('a:hover { color: red }')).toEqual([
      { property: 'color', value: 'red', line: 1 },
    ])
  })
})

describe('liveSourceFiles', () => {
  it('keeps non-test .ts files and only the CSS files that a .ts file imports', () => {
    const files: Record<string, string> = {
      '/s/a/x.ts': "import './index.css'\nimport '../b/style.css'",
      '/s/a/index.css': '',
      '/s/b/style.css': '',
      '/s/c/index.css': '', // dead: nothing imports it
      '/s/c/y.test.ts': "import './index.css'",
    }
    expect(liveSourceFiles(Object.keys(files), (p) => files[p]).sort()).toEqual([
      '/s/a/index.css',
      '/s/a/x.ts',
      '/s/b/style.css',
    ])
  })
})

describe('ui-default token usage', () => {
  it('scans the real component sources', () => {
    expect(live.some((p) => p.endsWith('Slider/nuxy-slider.ts'))).toBe(true)
    expect(live.some((p) => p.endsWith('Button/index.css'))).toBe(true)
  })

  it('never uses --syntax-comment / --syntax-keyword as a text color (they are surface greys)', () => {
    const offenders: string[] = []
    for (const file of live) {
      for (const d of findDeclarations(readFileSync(file, 'utf8'))) {
        if (d.property === 'color' && /--syntax-(comment|keyword)\b/.test(d.value)) {
          offenders.push(`${relative(COMPONENTS, file)}:${d.line} color: ${d.value}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('uses --control-accent, not --syntax-operator, for the accent', () => {
    const offenders: string[] = []
    for (const file of live) {
      const rel = relative(COMPONENTS, file)
      if (OPERATOR_ALLOW[rel]) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          if (text.includes('--syntax-operator')) offenders.push(`${rel}:${i + 1}`)
        })
    }
    expect(offenders).toEqual([])
  })

  it('every allow-listed file still exists and still needs the exception', () => {
    for (const rel of Object.keys(OPERATOR_ALLOW)) {
      expect(readFileSync(join(COMPONENTS, rel), 'utf8')).toContain('--syntax-operator')
    }
  })
})

describe('--control-accent', () => {
  it('base.css defines it on :root, defaulting to --syntax-operator', () => {
    expect(baseRootTokens(BASE_CSS).has('--control-accent')).toBe(true)
    expect(BASE_CSS).toMatch(/--control-accent:\s*var\(--syntax-operator\);/)
  })

  const themes = readdirSync(EXTENSIONS).filter((d) => d.startsWith('theme-'))

  it('finds the bundled themes', () => {
    expect(themes.length).toBeGreaterThanOrEqual(5)
  })

  it.each(themes)('%s sets control-accent equal to its accent', (theme) => {
    // bootstrap.ts applies both maps as CSS custom properties.
    const json = JSON.parse(readFileSync(join(EXTENSIONS, theme, 'theme.json'), 'utf8')) as {
      colors?: Record<string, string>
      tokens?: Record<string, string>
    }
    const colors = { ...json.colors, ...json.tokens }
    expect(colors.accent, 'accent').toBeTruthy()
    expect(colors['control-accent']?.toLowerCase()).toBe(colors.accent.toLowerCase())
  })
})

// Keep the resolver honest about relative paths.
describe('liveSourceFiles path resolution', () => {
  it('resolves ../ imports against the importing file', () => {
    const files: Record<string, string> = {
      '/r/MarkdownText/m.ts': "import '../Code/index.css'",
      '/r/Code/index.css': '',
    }
    expect(liveSourceFiles(Object.keys(files), (p) => files[p])).toContain('/r/Code/index.css')
  })
})
