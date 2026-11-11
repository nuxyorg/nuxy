#!/usr/bin/env node
/**
 * Install the Nuxy magnet/.torrent MIME handler for the current user.
 *
 * Copies a .desktop entry into ~/.local/share/applications and runs xdg-mime.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const opener = path.join(ROOT, 'scripts/nuxy-torrent-open.mjs')
const template = path.join(ROOT, 'packaging/linux/nuxy-torrent.desktop')

const appsDir = path.join(os.homedir(), '.local/share/applications')
const desktopPath = path.join(appsDir, 'nuxy-torrent.desktop')

fs.mkdirSync(appsDir, { recursive: true })

const execLine = `/usr/bin/env node "${opener}"`
const desktop = fs.readFileSync(template, 'utf8').replace('NUXY_TORRENT_OPEN_PLACEHOLDER', execLine)

fs.writeFileSync(desktopPath, desktop, { mode: 0o644 })
fs.chmodSync(opener, 0o755)

const update = spawnSync('update-desktop-database', [appsDir], { encoding: 'utf8' })
if (update.status !== 0 && update.error?.code !== 'ENOENT') {
  console.warn('update-desktop-database:', update.stderr || update.error)
}

for (const mime of ['x-scheme-handler/magnet', 'application/x-bittorrent']) {
  const r = spawnSync('xdg-mime', ['default', 'nuxy-torrent.desktop', mime], {
    encoding: 'utf8',
  })
  if (r.status !== 0) {
    console.error(`xdg-mime failed for ${mime}:`, r.stderr || r.error)
    process.exit(1)
  }
}

console.log('Installed:', desktopPath)
console.log('Exec:', execLine)
console.log('Defaults: x-scheme-handler/magnet, application/x-bittorrent → nuxy-torrent.desktop')
console.log('Try: xdg-open "magnet:?xt=urn:btih:0000000000000000000000000000000000000000"')
