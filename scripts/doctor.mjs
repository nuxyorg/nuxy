#!/usr/bin/env node
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { filterDoctorFiles, listRepoFiles } from './lib/doctor-files.mjs'
import { checkDeprecated } from './lib/doctor-deprecated.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const EXTENSIONS_DIR = path.resolve(ROOT, 'extensions')

// Named non-extension targets (folder prefixes)
const NAMED_TARGETS = {
  ui: 'packages/ui',
  'ui-default': 'extensions/ui-default',
  'nuxy-desktop': 'src',
  src: 'src',
}

const name = process.argv[2]

// Explicit file lists (from git, so .gitignored build output such as
// src/release/ is never scanned), filtered like the pre-commit hook.
async function runDoctor(prefix) {
  const files = filterDoctorFiles(listRepoFiles(ROOT), prefix)
  if (files.length === 0) {
    console.log('  No files to check.')
    process.exit(0)
  }
  // Deprecated ui-default components are rejected outright (see deprecated.ts).
  const deprecatedHits = await checkDeprecated(files, ROOT)
  const args = ['exec', 'lit-analyzer', ...files]
  const proc = spawn('pnpm', args, { cwd: ROOT, stdio: 'inherit' })
  proc.on('exit', (code) => process.exit(code || (deprecatedHits ? 1 : 0)))
}

function listExtensions() {
  return fs
    .readdirSync(EXTENSIONS_DIR)
    .filter((e) => fs.existsSync(path.join(EXTENSIONS_DIR, e, 'manifest.json')))
}

if (!name) {
  console.log('\n  Nuxy Doctor — Full Workspace Scan\n')
  await runDoctor()
} else if (NAMED_TARGETS[name]) {
  console.log(`\n  Nuxy Doctor — ${name}\n`)
  await runDoctor(NAMED_TARGETS[name])
} else {
  const extPath = path.join(EXTENSIONS_DIR, name)

  if (!fs.existsSync(path.join(extPath, 'manifest.json'))) {
    console.error(`\n  Unknown target: "${name}"`)
    console.error('\n  Named targets: ui, ui-default, nuxy-desktop')
    console.error('\n  Available extensions:')
    for (const ext of listExtensions()) console.error(`    ${ext}`)
    console.error()
    process.exit(1)
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'))
  console.log(`\n  Nuxy Doctor — ${manifest.name} (${manifest.id})\n`)
  await runDoctor(path.relative(ROOT, extPath))
}
