#!/usr/bin/env node
// UI Gallery screenshots: one PNG per gallery entry plus the Ctrl+K menu at
// every depth, in an isolated Nuxy instance. See USAGE in lib/gallery-screenshots.mjs.
//
// Gotchas (from the 2026-11-19 review):
// - the unix socket path must stay under 108 bytes (shortSocketPath);
// - the window is transparent and larger than the shell, so every shot clips
//   to the shell's bounding box.
import { spawnSync } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  USAGE,
  parseScreenshotArgs,
  screenshotName,
  shortSocketPath,
} from './lib/gallery-screenshots.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const GALLERY_ID = 'com.nuxy.ui-gallery'
const UNDER_XVFB = 'NUXY_SCREENSHOTS_UNDER_XVFB'

let opts
try {
  opts = parseScreenshotArgs(process.argv.slice(2), { tmpdir: os.tmpdir() })
} catch (err) {
  console.error(`${err.message}\n\n${USAGE}`)
  process.exit(2)
}
if (opts.help) {
  console.log(USAGE)
  process.exit(0)
}

// Re-run this script under xvfb-run so no window shows up on the desktop.
if (opts.xvfb && !process.env[UNDER_XVFB]) {
  const res = spawnSync(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1920x1080x24', process.execPath, ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, [UNDER_XVFB]: '1' } }
  )
  if (res.error?.code === 'ENOENT') {
    console.error('xvfb-run not found. Install xvfb, or pass --no-xvfb.')
    process.exit(1)
  }
  process.exit(res.status ?? 1)
}

try {
  await fetch(opts.url)
} catch {
  console.error(`No dev server at ${opts.url}. Start \`pnpm dev\` first (or pass --url).`)
  process.exit(1)
}

const require = createRequire(path.join(SRC, 'package.json'))
const { _electron } = require('@playwright/test')

mkdirSync(opts.out, { recursive: true })
const tmp = mkdtempSync(path.join(os.tmpdir(), 'nuxy-shots-'))
const dataDir = path.join(tmp, 'data')
mkdirSync(path.join(dataDir, 'com.nuxy.settings'), { recursive: true })
writeFileSync(
  path.join(dataDir, 'com.nuxy.settings', 'settings.json'),
  JSON.stringify({
    blurAction: 'none',
    escAction: 'none',
    showOnStartup: true,
    // Menu labels are typed to navigate Ctrl+K, so pin the UI language.
    preferredLanguages: ['en'],
    ...(opts.theme ? { theme: opts.theme } : {}),
  })
)

const env = {
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  NUXY_DATA_DIR: dataDir,
  NUXY_SOCKET_PATH: shortSocketPath(process.pid, {
    runtimeDir: process.env.XDG_RUNTIME_DIR,
    tmpdir: os.tmpdir(),
  }),
  VITE_DEV_SERVER_URL: opts.url,
  ELECTRON_OZONE_PLATFORM_HINT: 'x11',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.WAYLAND_DISPLAY

const app = await _electron.launch({
  executablePath: require('electron'),
  args: ['--no-sandbox', '--ozone-platform=x11', `--user-data-dir=${path.join(tmp, 'ud')}`, SRC],
  env,
  timeout: 30000,
})

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let saved = 0

// Report renderer errors from the first moment, so a broken uikit bundle shows up.
const reported = new Set()
const report = (kind, text) => {
  const line = `${kind}: ${String(text).slice(0, 300)}`
  if (!reported.has(line)) console.error(line)
  reported.add(line)
}
const watch = (w) => {
  w.on('pageerror', (e) => report('page error', e.message))
  w.on('console', (m) => m.type() === 'error' && report('console error', m.text()))
}
app.windows().forEach(watch)
app.on('window', watch)
app.process().stderr?.on('data', (d) => {
  for (const line of String(d).split('\n')) if (/error/i.test(line)) report('main', line.trim())
})

try {
  await pause(3000)
  const page = app.windows().find((w) => w.url().startsWith(opts.url)) ?? (await app.firstWindow())

  await page.waitForFunction(
    async (id) => {
      const r = await window.core?.ipc?.invoke('kernel', 'listTools', {})
      return Array.isArray(r?.data) && r.data.some((t) => JSON.stringify(t).includes(id))
    },
    GALLERY_ID,
    { timeout: 20000 }
  )
  await page.evaluate((id) => window.core.shell.openTool(id), GALLERY_ID)

  // The gallery renders in light DOM somewhere under the shell's shadow roots.
  const inGallery = (fn, arg) =>
    page.evaluate(
      ([src, a]) => {
        const find = (root) =>
          root?.querySelector?.('nuxy-tool-ui-gallery') ||
          [...(root?.querySelectorAll?.('*') ?? [])]
            .map((e) => e.shadowRoot && find(e.shadowRoot))
            .find(Boolean)
        const el = find(document.querySelector('nuxy-shell-view')?.shadowRoot)

        return el ? new Function('el', 'arg', src)(el, a) : null
      },
      [fn, arg]
    )

  await page.waitForFunction(
    () => {
      const find = (root) =>
        root?.querySelector?.('nuxy-tool-ui-gallery') ||
        [...(root?.querySelectorAll?.('*') ?? [])]
          .map((e) => e.shadowRoot && find(e.shadowRoot))
          .find(Boolean)
      return Boolean(find(document.querySelector('nuxy-shell-view')?.shadowRoot))
    },
    null,
    { timeout: 15000 }
  )
  await pause(1200)

  const shot = async (name) => {
    // nuxy-shell-view has no box and its backdrop fills the window; clip to the
    // <nuxy-shell> panel (the Ctrl+K palette renders inside its bounds).
    const box = await page.evaluate(() => {
      const shell = document
        .querySelector('nuxy-shell-view')
        ?.shadowRoot?.querySelector('nuxy-shell')
      const r = shell?.getBoundingClientRect()
      if (!r || r.width === 0 || r.height === 0) return null
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    })
    await page.screenshot({ path: path.join(opts.out, name), clip: box ?? undefined })
    saved++
  }

  const press = async (key, n = 1) => {
    for (let j = 0; j < n; j++) {
      await page.keyboard.press(key)
      await pause(120)
    }
  }
  if (opts.deprecated) {
    await press('Control+k')
    await page.keyboard.type('Show deprecated')
    await pause(150)
    await press('Enter')
    await pause(400)
  }

  const total = await inGallery("return el.querySelectorAll('nuxy-list-item').length")
  const count = Math.min(total ?? 0, opts.count)
  for (let i = 0; i < count; i++) {
    await pause(450)
    const label = await inGallery(
      "return el.querySelector('nuxy-heading')?.textContent?.trim() ?? ''"
    )
    await shot(screenshotName(i, label))
    await page.keyboard.press('ArrowDown')
  }

  if (opts.menu) {
    // Type a row label to select it, then open its submenu.
    const enter = async (label) => {
      await page.keyboard.type(label)
      await pause(150)
      await press('ArrowRight')
      await pause(400)
    }
    await press('Control+k')
    await pause(400)
    await shot('menu-0-root.png')
    const levels = ['Nested menu', 'Deeper', 'Level 3', 'Level 4']
    for (let d = 0; d < levels.length; d++) {
      await enter(levels[d])
      await shot(`menu-${d + 1}-${screenshotName(d + 1, levels[d]).slice(3)}`)
    }
    await press('Escape', levels.length + 1)
    await pause(300)
    await press('Control+k')
    await pause(300)
    await enter('Long submenu')
    await shot('menu-long.png')
    await press('Escape', 2)
  }
} finally {
  await app.close().catch(() => {})
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`Saved ${saved} screenshot(s) to ${opts.out}`)
