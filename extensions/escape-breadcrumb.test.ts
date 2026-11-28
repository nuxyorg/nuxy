import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ts from 'typescript'

/**
 * An Esc that does not close the tool must say where the user is: every
 * `key: 'Escape'` shell action declares a `breadcrumb`, which the omnibar shows
 * after the tool name (`🔍 › Disk Usage › Largest Files`).
 */
const extensionsDir = path.dirname(fileURLToPath(import.meta.url))
const SKIP_DIRS = new Set(['node_modules', 'dist', 'tests', 'ui-default', 'shell'])

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...sourceFiles(path.join(dir, entry.name)))
    } else if (/\.ts$/.test(entry.name) && !/\.(test|spec|d)\.ts$/.test(entry.name)) {
      out.push(path.join(dir, entry.name))
    }
  }
  return out
}

function propName(p: ts.ObjectLiteralElementLike): string | null {
  if (!p.name) return null
  if (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) return p.name.text
  return null
}

function missingBreadcrumbs(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8')
  if (!text.includes('Escape')) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const missing: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const props = node.properties
      const isEscape = props.some(
        (p) =>
          ts.isPropertyAssignment(p) &&
          propName(p) === 'key' &&
          ts.isStringLiteral(p.initializer) &&
          p.initializer.text === 'Escape'
      )
      const hasLabel = props.some((p) => propName(p) === 'label')
      if (isEscape && hasLabel && !props.some((p) => propName(p) === 'breadcrumb')) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart())
        missing.push(`${path.relative(extensionsDir, file)}:${line + 1}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return missing
}

describe('Escape shell actions name their screen in the omnibar', () => {
  it("every `key: 'Escape'` action declares a breadcrumb", () => {
    const missing = sourceFiles(extensionsDir).flatMap(missingBreadcrumbs)
    expect(missing).toEqual([])
  })
})
