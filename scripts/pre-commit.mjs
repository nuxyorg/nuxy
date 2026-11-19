#!/usr/bin/env node
// Nuxy Doctor on staged files: deprecated ui-default components, then
// lit-analyzer. Run by .githooks/pre-commit. Skip once: git commit --no-verify
import { execFileSync, spawnSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { checkDeprecated } from './lib/doctor-deprecated.mjs'
import { filterDoctorFiles } from './lib/doctor-files.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const staged = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)

const files = filterDoctorFiles(staged)
if (files.length === 0) process.exit(0)

if (await checkDeprecated(files, ROOT)) {
  console.error('Replace the deprecated components, or commit with --no-verify to skip.')
  process.exit(1)
}

console.log(`nuxy doctor: checking ${files.length} staged file(s)...`)
const result = spawnSync('pnpm', ['exec', 'lit-analyzer', ...files], {
  cwd: ROOT,
  stdio: 'inherit',
})
if (result.status !== 0) {
  console.error('\nnuxy doctor found problems in staged files.')
  console.error('Fix them, or commit with --no-verify to skip.')
  process.exit(1)
}
