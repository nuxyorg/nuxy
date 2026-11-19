#!/usr/bin/env node
// Deprecated ui-default component check on the given repo-relative files
// (used by the pre-commit hook; `pnpm doctor` runs the same check itself).
import { checkDeprecated } from './lib/doctor-deprecated.mjs'

const files = process.argv.slice(2)
process.exit((await checkDeprecated(files)) ? 1 : 0)
