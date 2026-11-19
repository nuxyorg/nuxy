// Pure helpers for scripts/gallery-screenshots.mjs (argument parsing, socket
// path, file names). Kept free of Electron/Playwright so they unit-test fast.
import path from 'path'

/** sockaddr_un.sun_path is 108 bytes including the NUL terminator. */
export const MAX_SOCKET_PATH = 108

const DEFAULT_URL = 'http://localhost:6899/'

export const USAGE = `Usage: pnpm gallery-screenshots [theme] [options]

Opens the UI Gallery in an isolated Nuxy instance (own settings dir, socket and
Chromium profile, English UI) and saves one PNG per entry plus the Ctrl+K menu levels.
Needs a running \`pnpm dev\` (Vite on port 6899) and xvfb-run.

  theme                 cursor | dark | black | light | sakura (default: settings default)
  --theme <name>        same as the positional theme
  --out <dir>           output folder (default: $TMPDIR/nuxy-gallery-<theme>)
  --url <url>           Vite dev server (default: ${DEFAULT_URL})
  --count <n>           only the first n entries
  --no-menu             skip the Ctrl+K menu shots
  --no-xvfb             use the current display instead of xvfb-run
  --deprecated          include deprecated components (hidden by default)
  --help                show this message`

/**
 * argv (without node + script) → options, or `{ help: true }`.
 * Throws an Error with a user-facing message on bad input.
 */
export function parseScreenshotArgs(argv, { tmpdir = '/tmp', cwd = process.cwd() } = {}) {
  const opts = {
    theme: '',
    out: '',
    url: DEFAULT_URL,
    count: Infinity,
    menu: true,
    xvfb: true,
    deprecated: false,
  }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--no-menu') opts.menu = false
    else if (arg === '--no-xvfb') opts.xvfb = false
    else if (arg === '--deprecated') opts.deprecated = true
    else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq === -1 ? arg : arg.slice(0, eq)
      if (!['--theme', '--out', '--url', '--count'].includes(name)) {
        throw new Error(`Unknown option: ${arg}`)
      }
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1)
      if (value === undefined || value === '') throw new Error(`${name} needs a value`)
      if (name === '--theme') opts.theme = value
      if (name === '--out') opts.out = value
      if (name === '--url') opts.url = value.endsWith('/') ? value : `${value}/`
      if (name === '--count') {
        const n = Number(value)
        if (!Number.isInteger(n) || n < 1) throw new Error(`--count must be a positive integer`)
        opts.count = n
      }
    } else positional.push(arg)
  }
  if (positional.length > 1) throw new Error('Pass at most one theme')
  if (positional.length === 1) opts.theme = positional[0]
  opts.out = opts.out
    ? path.resolve(cwd, opts.out)
    : path.join(tmpdir, `nuxy-gallery-${opts.theme || 'default'}`)
  return opts
}

/** A socket path that fits sun_path: runtime dir, then tmpdir, then /tmp. */
export function shortSocketPath(pid, { runtimeDir, tmpdir }) {
  const name = `nxg-${pid}.sock`
  for (const dir of [runtimeDir, tmpdir]) {
    if (!dir) continue
    const candidate = path.join(dir, name)
    if (Buffer.byteLength(candidate) < MAX_SOCKET_PATH) return candidate
  }
  return path.join('/tmp', name)
}

/** `03-poster-card.png` from index 3 and label "Poster card". */
export function screenshotName(index, label) {
  const slug = String(label)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const num = String(index).padStart(2, '0')
  return slug ? `${num}-${slug}.png` : `${num}.png`
}
