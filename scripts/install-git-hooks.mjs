#!/usr/bin/env node
// postinstall: use the tracked .githooks/ folder (see scripts/lib/git-hooks.mjs).
import path from 'path'
import { fileURLToPath } from 'url'
import { HOOKS_PATH, installHooks } from './lib/git-hooks.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

try {
  const action = installHooks(ROOT)
  if (action === 'set') console.log(`git hooks: core.hooksPath → ${HOOKS_PATH}`)
  if (action === 'custom') {
    console.log(`git hooks: core.hooksPath is customized; ${HOOKS_PATH}/pre-commit not installed.`)
  }
} catch (err) {
  // Never fail an install over hooks.
  console.warn(`git hooks: skipped (${err.message})`)
}
