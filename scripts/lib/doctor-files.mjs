// Which files `nuxy doctor` (lit-analyzer) checks. Shared by the full scan and
// mirrored by the pre-commit hook, so both skip build output and tests.
import { execFileSync } from 'child_process'

const ROOTS = ['src/', 'extensions/', 'packages/ui/']
const BUILD_DIR = /(^|\/)(node_modules|dist|dist-electron|release)\//
const SKIPPED_FILE = /(\.(test|spec)\.tsx?|\.d\.ts)$/

/**
 * Repo-relative paths → the ones lit-analyzer should check: `.ts`/`.tsx` under
 * src/, extensions/ or packages/ui/, outside build dirs, no tests or `.d.ts`.
 * With `prefix` (e.g. `extensions/ollama`), only files inside that folder.
 */
export function filterDoctorFiles(paths, prefix) {
  const dir = prefix ? `${prefix.replace(/\/+$/, '')}/` : null
  return paths.filter(
    (p) =>
      /\.tsx?$/.test(p) &&
      ROOTS.some((root) => p.startsWith(root)) &&
      (!dir || p.startsWith(dir)) &&
      !BUILD_DIR.test(p) &&
      !SKIPPED_FILE.test(p)
  )
}

/** Tracked and untracked (not ignored) files in the repo at `root`. */
export function listRepoFiles(root) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean)
}
