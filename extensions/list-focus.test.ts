import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ts from 'typescript'

/**
 * List focus rule (rules/EXTENSION_GUIDE.md): while the omnibar has focus no row
 * is selected, and ArrowDown hands focus to the list. So a list controller starts
 * on the omnibar (`selectedIndex: -1`), and a key that acts on a row without a
 * modifier (Space, Delete, a letter) declares `activeOn` (list focus, a row).
 */
const extensionsDir = path.dirname(fileURLToPath(import.meta.url))
const SKIP_DIRS = new Set(['node_modules', 'dist', 'tests', 'ui-default', 'shell', 'ui-gallery'])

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

function prop(node: ts.ObjectLiteralExpression, name: string): ts.ObjectLiteralElementLike | null {
  return node.properties.find((p) => propName(p) === name) ?? null
}

function where(source: ts.SourceFile, file: string, node: ts.Node): string {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart())
  return `${path.relative(extensionsDir, file)}:${line + 1}`
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}

/** `super(EXT_ID, { …, selectedIndex: 0 }, …)`: a list that starts with a row selected. */
function preselectedLists(file: string): string[] {
  const source = parse(file)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      for (const arg of node.arguments) {
        if (!ts.isObjectLiteralExpression(arg)) continue
        const index = prop(arg, 'selectedIndex')
        // A cursor kept behind a focus flag (grids, dashboards) is fine: no highlight then.
        const flagged = ['listFocused', 'gridFocused', 'dashFocused'].some((f) => prop(arg, f))
        if (
          index &&
          !flagged &&
          ts.isPropertyAssignment(index) &&
          ts.isNumericLiteral(index.initializer) // `-1` is a prefix expression, not a literal
        ) {
          found.push(where(source, file, index))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Plain Space / Delete / letter actions without `activeOn`. */
function rowKeysWithoutActiveOn(file: string): string[] {
  const source = parse(file)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const key = prop(node, 'key')
      if (key && ts.isPropertyAssignment(key) && ts.isStringLiteral(key.initializer)) {
        const k = key.initializer.text
        const rowKey = k === ' ' || k === 'Delete' || /^[a-z]$/i.test(k)
        const isAction = !!prop(node, 'handler') || !!prop(node, 'label')
        if (rowKey && isAction && !prop(node, 'modifiers') && !prop(node, 'activeOn')) {
          found.push(where(source, file, node))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('list focus rule', () => {
  const files = sourceFiles(extensionsDir)

  it('list controllers start on the omnibar (selectedIndex: -1), not on row 0', () => {
    expect(files.flatMap(preselectedLists)).toEqual([])
  })

  it('plain Space / Delete / letter actions declare activeOn', () => {
    expect(files.flatMap(rowKeysWithoutActiveOn)).toEqual([])
  })
})
