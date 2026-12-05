import type { SpawnHandle, SpawnOptions } from '@nuxyorg/core'
import { quoteArg } from './entries.ts'

export type Spawn = (cmd: string, args: string[], opts?: SpawnOptions) => SpawnHandle

export type SessionState = 'locked' | 'unlocking' | 'unlocked'

export type UnlockResult =
  | { ok: true }
  /** cancelled: dialog dismissed · missing: zenity or keepassxc-cli not installed · failed: wrong password, unreadable file */
  | { ok: false; reason: 'cancelled' | 'missing' | 'failed' }

/** A cli word: a plain flag or command written as is, or `{ arg }` that is quoted. */
export type CliWord = string | { arg: string }

/** Exit code the unlock script uses for a dismissed password dialog. */
const EXIT_CANCELLED = 75
const EXIT_MISSING = 127
/** After stdin is closed the cli exits by itself; kill it if it has not by then. */
const KILL_GRACE_MS = 1500

/**
 * `sh -c` script: $1 database, $2 dialog title. zenity asks for the master password and it
 * goes straight into `keepassxc-cli open`'s stdin, then `cat` forwards the commands Nuxy
 * writes. The master password never passes through Nuxy (needs `pkill`, procps). stderr is dropped: the cli writes
 * its errors there late and out of order, so an empty answer means "failed / not found".
 */
export const UNLOCK_SCRIPT = [
  'command -v keepassxc-cli >/dev/null 2>&1 || exit 127',
  'command -v zenity >/dev/null 2>&1 || exit 127',
  'pw=$(zenity --password --title="$2" 2>/dev/null) || exit 75',
  // When the cli exits (wrong password, crash) `cat` would keep waiting on stdin and the
  // script would never end: stop this script's own `cat` and keep the cli's exit code.
  `{ printf '%s\\n' "$pw"; pw=; exec cat; } | { keepassxc-cli open -q -- "$1" 2>/dev/null; st=$?; pkill -P $$ -x cat; exit $st; }`,
].join('\n')

interface Pending {
  line: string
  resolve: (output: string) => void
  reject: (err: Error) => void
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * One `keepassxc-cli open` session. Commands run one at a time: a command's answer is
 * everything up to the next prompt (`<file name>> `), minus the echoed command line.
 */
export class CliSession {
  private proc: SpawnHandle | null = null
  private prompt = ''
  private buffer = ''
  private queue: Pending[] = []
  private current: Pending | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private unlockDone: ((result: UnlockResult) => void) | null = null
  private lockListeners: Array<() => void> = []
  private _state: SessionState = 'locked'

  constructor(
    private readonly spawn: Spawn,
    private readonly opts: { timeoutMs: number }
  ) {}

  get state(): SessionState {
    return this._state
  }

  onLock(listener: () => void): void {
    this.lockListeners.push(listener)
  }

  unlock(dbPath: string, title: string): Promise<UnlockResult> {
    if (this._state === 'unlocking' && this.unlocking) return this.unlocking
    if (this._state === 'unlocked') return Promise.resolve({ ok: true })
    this._state = 'unlocking'
    this.prompt = `${basename(dbPath)}> `
    this.buffer = ''
    const proc = this.spawn('sh', ['-c', UNLOCK_SCRIPT, 'nuxy-keepassxc', dbPath, title], {
      stdin: true,
    })
    this.proc = proc
    this.unlocking = new Promise<UnlockResult>((resolve) => {
      this.unlockDone = resolve
      proc.onData((chunk) => {
        if (this.proc === proc) this.onData(chunk)
      })
      proc.onClose((code) => {
        if (this.proc === proc) this.onExit(code)
        else this.exited.add(proc)
      })
    })
    return this.unlocking
  }

  private unlocking: Promise<UnlockResult> | null = null

  /** Processes that exited after a lock: they need no kill. */
  private exited = new WeakSet<SpawnHandle>()

  run(words: CliWord[]): Promise<string> {
    if (this._state !== 'unlocked') return Promise.reject(new Error('Database is locked'))
    let line: string
    try {
      line = words.map((w) => (typeof w === 'string' ? w : quoteArg(w.arg))).join(' ')
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)))
    }
    return new Promise<string>((resolve, reject) => {
      this.queue.push({ line, resolve, reject })
      this.next()
    })
  }

  lock(): void {
    const proc = this.proc
    if (!proc) return
    this.proc = null
    this.teardown(new Error('Database locked'))
    proc.end?.()
    setTimeout(() => {
      if (this.exited.has(proc)) return
      try {
        proc.kill('SIGTERM')
      } catch {
        /* already gone */
      }
    }, KILL_GRACE_MS)
  }

  private next(): void {
    if (this.current || !this.proc) return
    const item = this.queue.shift()
    if (!item) return
    this.current = item
    this.buffer = ''
    this.timer = setTimeout(() => {
      item.reject(new Error('keepassxc-cli timed out'))
      this.current = null
      this.lock()
    }, this.opts.timeoutMs)
    this.proc.write?.(`${item.line}\n`)
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    if (!this.buffer.endsWith(this.prompt)) return
    const body = this.buffer.slice(0, -this.prompt.length)
    this.buffer = ''
    if (this._state === 'unlocking') {
      this._state = 'unlocked'
      this.unlockDone?.({ ok: true })
      this.unlockDone = null
      return
    }
    const item = this.current
    if (!item) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.current = null
    const echo = `${item.line}\n`
    item.resolve(body.startsWith(echo) ? body.slice(echo.length) : body)
    this.next()
  }

  private onExit(code: number | null): void {
    this.proc = null
    if (this._state === 'unlocking') {
      const reason =
        code === EXIT_CANCELLED ? 'cancelled' : code === EXIT_MISSING ? 'missing' : 'failed'
      this.unlockDone?.({ ok: false, reason })
      this.unlockDone = null
      this._state = 'locked'
      return
    }
    this.teardown(new Error('keepassxc-cli exited'))
  }

  /** Rejects whatever is waiting and reports the lock once. */
  private teardown(err: Error): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const waiting = [...(this.current ? [this.current] : []), ...this.queue]
    this.current = null
    this.queue = []
    this.buffer = ''
    for (const item of waiting) item.reject(err)
    if (this.unlockDone) {
      this.unlockDone({ ok: false, reason: 'cancelled' })
      this.unlockDone = null
    }
    const wasLocked = this._state === 'locked'
    this._state = 'locked'
    if (!wasLocked) for (const fn of this.lockListeners) fn()
  }
}
