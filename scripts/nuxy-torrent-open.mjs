#!/usr/bin/env node
/**
 * Encode a magnet / .torrent target and hand it to Nuxy as
 * `nuxy://qbittorrent/add?url=…`.
 *
 * Prefer the control socket when Nuxy is already running; otherwise cold-start
 * Electron with `--open=<deeplink>` (second-instance also works).
 *
 * Usage:
 *   node scripts/nuxy-torrent-open.mjs 'magnet:?xt=…'
 *   node scripts/nuxy-torrent-open.mjs /path/to/file.torrent
 *   node scripts/nuxy-torrent-open.mjs 'https://example.com/a.torrent'
 */
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { buildQbittorrentAddDeeplink, resolveTorrentTargetArgv } from './lib/torrent-deeplink.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

const target = resolveTorrentTargetArgv(process.argv)
if (!target) {
  console.error('Usage: nuxy-torrent-open.mjs <magnet-url|torrent-url|torrent-path>')
  process.exit(2)
}

const deeplink = buildQbittorrentAddDeeplink(target)
if (!deeplink) {
  console.error('Not a magnet / .torrent target:', target)
  process.exit(2)
}

// Same lookup as the app (src/electron/bootstrap/socket-path.ts).
const runtimeDir = process.env.XDG_RUNTIME_DIR
const socketPath =
  process.env.NUXY_SOCKET_PATH ||
  path.join(runtimeDir && path.isAbsolute(runtimeDir) ? runtimeDir : os.tmpdir(), 'nuxy.sock')

function sendSocketOpen(url) {
  return new Promise((resolve, reject) => {
    const client = net.connect(socketPath, () => {
      client.write(`open:${url}`)
      client.end()
    })
    client.on('error', reject)
    client.on('close', () => resolve())
  })
}

function resolveElectronBinary() {
  if (process.env.NUXY_ELECTRON_BIN) return process.env.NUXY_ELECTRON_BIN
  try {
    const require = createRequire(path.join(SRC, 'package.json'))
    return require('electron')
  } catch {
    try {
      const require = createRequire(path.join(ROOT, 'package.json'))
      return require('electron')
    } catch {
      return null
    }
  }
}

async function coldStart(url) {
  const electronBin = resolveElectronBinary()
  if (!electronBin) {
    console.error('Electron binary not found. Set NUXY_ELECTRON_BIN or run from a pnpm install.')
    process.exit(1)
  }
  const child = spawn(electronBin, ['--no-sandbox', '.', `--open=${url}`], {
    cwd: SRC,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env },
  })
  child.unref()
}

try {
  if (fs.existsSync(socketPath)) {
    await sendSocketOpen(deeplink)
    process.exit(0)
  }
} catch {
  // fall through to cold start
}

await coldStart(deeplink)
process.exit(0)
