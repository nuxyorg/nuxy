#!/usr/bin/env node
/**
 * Make `scripts/nuxy-open.mjs` the handler for `nuxy://` links (current user).
 * Writes ~/.local/share/applications/nuxy-open.desktop and runs xdg-mime.
 * Undo with `pnpm deeplink-handler:uninstall`.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildDesktopEntry, DESKTOP_FILE, MIME } from './lib/deeplink-handler.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const opener = path.join(path.resolve(__dirname, '..'), 'scripts/nuxy-open.mjs')
const appsDir = path.join(os.homedir(), '.local/share/applications')
const desktopPath = path.join(appsDir, DESKTOP_FILE)

const previous = spawnSync('xdg-mime', ['query', 'default', MIME], { encoding: 'utf8' })
const before = previous.stdout?.trim()

fs.mkdirSync(appsDir, { recursive: true })
fs.writeFileSync(desktopPath, buildDesktopEntry(process.execPath, opener), { mode: 0o644 })
fs.chmodSync(opener, 0o755)

const update = spawnSync('update-desktop-database', [appsDir], { encoding: 'utf8' })
if (update.status !== 0 && update.error?.code !== 'ENOENT') {
  console.warn('update-desktop-database:', update.stderr || update.error)
}

const r = spawnSync('xdg-mime', ['default', DESKTOP_FILE, MIME], { encoding: 'utf8' })
if (r.status !== 0) {
  console.error(`xdg-mime failed for ${MIME}:`, r.stderr || r.error)
  process.exit(1)
}

console.log('Installed:', desktopPath)
if (before && before !== DESKTOP_FILE) console.log(`Previous ${MIME} handler: ${before}`)
console.log(`Default: ${MIME} → ${DESKTOP_FILE}`)
console.log('Try: xdg-open "nuxy://com.nuxy.settings"')
