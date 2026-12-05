import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { SpawnHandle } from '@nuxyorg/core'
import type {
  CopyField,
  CopyResult,
  Entry,
  EntryDetails,
  ListResult,
  Status,
  UnlockError,
} from './types.ts'
import { CliSession, type Spawn } from './utils/cli-session.ts'
import { filterEntries, parseEntryList } from './utils/entries.ts'

export const EXT_ID = 'com.nuxy.keepassxc'

/** One cli command (a database read) should never take this long. */
const CLI_TIMEOUT_MS = 10_000
const DEFAULTS = { clearClipboardSec: 10, lockAfterMin: 15 }
const SCREENSAVER_ARGS = [
  'monitor',
  '--session',
  '--dest',
  'org.gnome.ScreenSaver',
  '--object-path',
  '/org/gnome/ScreenSaver',
]

/** Runs `wl-copy` with `text` on stdin (never on the command line). Resolves its exit code. */
function wlCopy(spawn: Spawn, args: string[], text?: string): Promise<number | null> {
  return new Promise((resolve) => {
    let handle: SpawnHandle
    try {
      handle = spawn('wl-copy', args, text === undefined ? undefined : { stdin: true })
    } catch {
      resolve(null)
      return
    }
    handle.onClose((code) => resolve(code))
    if (text !== undefined) {
      handle.write?.(text)
      handle.end?.()
    }
  })
}

function toNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export function createKeepassxc(core: CoreContext): void {
  core.registry.registerTool({ name: 'keepassxc' })

  const spawn: Spawn = (cmd, args, opts) => core.shell.spawn(cmd, args, opts)
  const session = new CliSession(spawn, { timeoutMs: CLI_TIMEOUT_MS })

  let entries: Entry[] | null = null
  let lastError: UnlockError | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let clearTimer: ReturnType<typeof setTimeout> | null = null
  let screenMonitor: SpawnHandle | null = null

  session.onLock(() => {
    entries = null
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    stopScreenMonitor()
    core.logger.info('[keepassxc] database locked')
  })

  async function setting<T>(key: string): Promise<T | null> {
    try {
      return await core.settings.read<T>(key)
    } catch {
      return null
    }
  }

  async function databasePath(): Promise<string> {
    const raw = ((await setting<string>('databasePath')) ?? '').trim()
    if (raw === '~' || raw.startsWith('~/')) {
      return core.fs.homedir().replace(/\/+$/, '') + raw.slice(1)
    }
    return raw
  }

  async function status(): Promise<Status> {
    return { state: session.state, database: await databasePath(), error: lastError }
  }

  /** Every call counts as activity: the database locks after `lockAfterMin` without one. */
  async function touch(): Promise<void> {
    if (session.state !== 'unlocked') return
    const minutes = toNumber(await setting('lockAfterMin'), DEFAULTS.lockAfterMin)
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = minutes > 0 ? setTimeout(() => session.lock(), minutes * 60_000) : null
  }

  function stopScreenMonitor(): void {
    const mon = screenMonitor
    screenMonitor = null
    try {
      mon?.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }

  async function startScreenMonitor(): Promise<void> {
    if ((await setting<boolean>('lockOnScreenLock')) === false) return
    let handle: SpawnHandle
    try {
      handle = spawn('gdbus', SCREENSAVER_ARGS)
    } catch {
      return
    }
    screenMonitor = handle
    let pending = ''
    handle.onData((chunk) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      if (lines.some((l) => l.includes('ScreenSaver.ActiveChanged (true,)'))) session.lock()
    })
    handle.onClose(() => {
      if (screenMonitor === handle) screenMonitor = null
    })
  }

  async function loadEntries(refresh: boolean): Promise<Entry[]> {
    if (session.state !== 'unlocked') return []
    if (!entries || refresh) entries = parseEntryList(await session.run(['ls', '-R', '-f']))
    return entries
  }

  async function readDetails(path: string): Promise<EntryDetails | null> {
    if (session.state !== 'unlocked') return null
    const out = await session.run(['show', '-a', 'UserName', '-a', 'URL', { arg: path }])
    const [username = '', url = ''] = out.split('\n')
    return { path, username, url }
  }

  /** The clipboard still holds a password-manager secret after the timeout: clear it. */
  function scheduleClear(seconds: number): void {
    if (clearTimer) clearTimeout(clearTimer)
    clearTimer = null
    if (seconds <= 0) return
    clearTimer = setTimeout(() => {
      clearTimer = null
      void (async () => {
        try {
          const info = await core.clipboard.readTextInfo()
          if (info.concealed) await wlCopy(spawn, ['--clear'])
        } catch (err) {
          core.logger.warn('[keepassxc] clipboard clear failed', {
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })()
    }, seconds * 1000)
  }

  /** Reads one field. The password and TOTP stay in this function and wl-copy's stdin. */
  async function copy(path: string, field: CopyField): Promise<CopyResult> {
    if (session.state !== 'unlocked') return { ok: false, reason: 'locked' }
    if (field === 'username') {
      const d = await readDetails(path)
      if (!d?.username) return { ok: false, reason: 'empty' }
      await core.clipboard.writeText(d.username)
      return { ok: true, clearAfterSec: 0 }
    }
    const words = field === 'totp' ? ['show', '-t'] : ['show', '-s', '-a', 'Password']
    let secret = (await session.run([...words, { arg: path }])).replace(/\n$/, '')
    if (!secret) return { ok: false, reason: 'empty' }
    const code = await wlCopy(spawn, ['--sensitive'], secret)
    secret = ''
    if (code !== 0) return { ok: false, reason: 'clipboard' }
    const seconds = toNumber(await setting('clearClipboardSec'), DEFAULTS.clearClipboardSec)
    scheduleClear(seconds)
    return { ok: true, clearAfterSec: seconds }
  }

  core.ipc.handle('status', async (): Promise<Status> => {
    await touch()
    return status()
  })

  core.ipc.handle('unlock', async (): Promise<Status> => {
    if (session.state !== 'locked') return status()
    const db = await databasePath()
    if (!db || !(await core.fs.fileExists(db))) {
      lastError = 'noDatabase'
      return status()
    }
    lastError = null
    // The dialog can stay open longer than an IPC call may take: answer now, the
    // frontend polls `status` until the state leaves `unlocking`.
    void session.unlock(db, core.i18n.t('dialog.unlockTitle')).then(async (result) => {
      if (!result.ok) {
        lastError = result.reason
        core.logger.info(`[keepassxc] unlock did not complete: ${result.reason}`)
        return
      }
      core.logger.info('[keepassxc] database unlocked')
      await touch()
      await startScreenMonitor()
    })
    return status()
  })

  core.ipc.handle('lock', async (): Promise<Status> => {
    session.lock()
    return status()
  })

  core.ipc.handle('list', async (payload: unknown): Promise<ListResult> => {
    const p = (payload ?? {}) as { query?: unknown; refresh?: unknown }
    const query = typeof p.query === 'string' ? p.query : ''
    await touch()
    const all = await loadEntries(p.refresh === true)
    return { ...(await status()), entries: filterEntries(all, query), total: all.length }
  })

  core.ipc.handle('details', async (payload: unknown): Promise<EntryDetails | null> => {
    const path = (payload as { path?: unknown } | null)?.path
    if (typeof path !== 'string') return null
    await touch()
    return readDetails(path)
  })

  core.ipc.handle('copy', async (payload: unknown): Promise<CopyResult> => {
    const p = (payload ?? {}) as { path?: unknown; field?: unknown }
    const field = p.field
    if (
      typeof p.path !== 'string' ||
      (field !== 'password' && field !== 'username' && field !== 'totp')
    ) {
      return { ok: false, reason: 'failed' }
    }
    await touch()
    try {
      return await copy(p.path, field)
    } catch (err) {
      // The message is the cli's (timeout / exit); it never contains a secret.
      core.logger.warn('[keepassxc] copy failed', {
        field,
        error: err instanceof Error ? err.message : String(err),
      })
      return { ok: false, reason: session.state === 'unlocked' ? 'failed' : 'locked' }
    }
  })

  core.ipc.handle('openUrl', async (payload: unknown): Promise<boolean> => {
    const path = (payload as { path?: unknown } | null)?.path
    if (typeof path !== 'string') return false
    await touch()
    const d = await readDetails(path)
    if (!d || !/^https?:\/\//i.test(d.url)) return false
    await core.shell.open(d.url)
    return true
  })
}

export function register(core: CoreContext): void {
  createKeepassxc(core)
}
