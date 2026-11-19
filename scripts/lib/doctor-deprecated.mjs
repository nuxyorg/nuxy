// `nuxy doctor` check: rejects deprecated ui-default components outside the UI
// kit itself and the gallery. The list lives in extensions/ui-default/src/deprecated.ts
// (import-free, so Node loads it directly).
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const EXEMPT = /^extensions\/(ui-default|ui-gallery)\//

export async function loadDeprecatedComponents() {
  const mod = await import(path.join(ROOT, 'extensions/ui-default/src/deprecated.ts'))
  return mod.DEPRECATED_COMPONENTS
}

function escape(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Repo-relative paths → one entry per use of a deprecated tag: `<tag` in a
 * template or `'tag'` in a string (createElement, selectors). A longer tag that
 * merely starts with a deprecated one (`nuxy-code-block` vs `nuxy-code`) is not a hit.
 */
export function findDeprecatedUsages(files, readFile, deprecated) {
  const patterns = deprecated.map((c) => ({
    c,
    re: new RegExp(`<${escape(c.tag)}(?![\\w-])|['"\`]${escape(c.tag)}['"\`]`, 'g'),
  }))
  const hits = []
  for (const file of files) {
    if (EXEMPT.test(file)) continue
    const text = readFile(file)
    if (!text) continue
    for (const { c, re } of patterns) {
      re.lastIndex = 0
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const line = text.slice(0, m.index).split('\n').length
        const instead = c.replacement ? ` Use ${c.replacement} instead.` : ''
        hits.push({
          file,
          line,
          tag: c.tag,
          message: `<${c.tag}> is deprecated (${c.reason}).${instead}`,
        })
      }
    }
  }
  return hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** Runs the check on repo-relative `files`; prints hits and returns their count. */
export async function checkDeprecated(files, root = ROOT) {
  const deprecated = await loadDeprecatedComponents()
  const hits = findDeprecatedUsages(
    files,
    (p) => {
      try {
        return fs.readFileSync(path.join(root, p), 'utf8')
      } catch {
        return ''
      }
    },
    deprecated
  )
  for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.message}`)
  if (hits.length) {
    console.error(`\n  nuxy doctor: ${hits.length} use(s) of deprecated components.\n`)
  }
  return hits.length
}
