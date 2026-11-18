#!/usr/bin/env node
/**
 * OS handler for `nuxy://` URLs (installed by `pnpm deeplink-handler:install`).
 *
 * - Nuxy running → writes `open:<url>` to the control socket.
 * - Not running  → a background URL (`bg=1`) is dropped silently; any other
 *   URL cold-starts Nuxy with `--open=<url>`.
 *
 * Never prints or logs the URL.
 *
 * Usage: node scripts/nuxy-open.mjs 'nuxy://<extension-id>/<path>?<query>'
 */
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { openNuxyUrl } from './lib/nuxy-open.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

function send(socketPath, line) {
  return new Promise((resolve, reject) => {
    const client = net.connect(socketPath, () => {
      client.end(line)
    })
    client.on('error', reject)
    client.on('close', (hadError) => (hadError ? reject(new Error('socket closed')) : resolve()))
  })
}

function resolveElectronBinary() {
  if (process.env.NUXY_ELECTRON_BIN) return process.env.NUXY_ELECTRON_BIN
  for (const base of [SRC, ROOT]) {
    try {
      return createRequire(path.join(base, 'package.json'))('electron')
    } catch {
      // try the next location
    }
  }
  return null
}

async function coldStart(url) {
  const electronBin = resolveElectronBinary()
  if (!electronBin) {
    console.error('nuxy-open: Electron binary not found (set NUXY_ELECTRON_BIN).')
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

const result = await openNuxyUrl(process.argv[2], {
  env: process.env,
  tmpdir: os.tmpdir(),
  exists: (p) => fs.existsSync(p),
  send,
  coldStart,
})

if (result === 'invalid') {
  console.error('nuxy-open: expected one nuxy:// URL (max 64 KB).')
  process.exit(2)
}
process.exit(0)
