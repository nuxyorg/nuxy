#!/usr/bin/env node
/**
 * Remove the `nuxy://` handler installed by `pnpm deeplink-handler:install`.
 *
 * Without a handler, every `nuxy://` link a browser extension opens in the
 * background makes the desktop show an "Open With" window. Stop or unpair
 * Beaver in the browser first.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { DESKTOP_FILE, removeMimeDefault } from './lib/deeplink-handler.mjs'

console.warn(
  'Warning: turn off sending in the Beaver browser extension (or unpair it) first.\n' +
    'Without a nuxy:// handler, each background link opens an "Open With" window.'
)

const appsDir = path.join(os.homedir(), '.local/share/applications')
const desktopPath = path.join(appsDir, DESKTOP_FILE)
fs.rmSync(desktopPath, { force: true })

const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
for (const list of [path.join(configHome, 'mimeapps.list'), path.join(appsDir, 'mimeapps.list')]) {
  if (!fs.existsSync(list)) continue
  const text = fs.readFileSync(list, 'utf8')
  const next = removeMimeDefault(text)
  if (next !== text) fs.writeFileSync(list, next)
}

const update = spawnSync('update-desktop-database', [appsDir], { encoding: 'utf8' })
if (update.status !== 0 && update.error?.code !== 'ENOENT') {
  console.warn('update-desktop-database:', update.stderr || update.error)
}
console.log('Removed:', desktopPath)
