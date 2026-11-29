import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'child_process'
import fs from 'fs'
import { createInterface } from 'readline'
import { ELEVATE_MAX_MINUTES } from '@nuxyorg/core'
import type {
  ElevateErrorCode,
  ElevateRunRequest,
  ElevateRunResult,
  ElevateStatus,
} from '@nuxyorg/core'
import { HELPER_SOURCE } from './helper-source'

export const MAX_SESSION_MINUTES = ELEVATE_MAX_MINUTES
/** How long the password dialog may stay open before a session start gives up. */
const READY_TIMEOUT_MS = 180_000
const DEFAULT_RUN_SECS = 120
const MAX_RUN_SECS = 600
const MAX_OUTPUT = 8 * 1024 * 1024
const MAX_ARGS = 256
const MAX_ARG_LENGTH = 64 * 1024

const PKEXEC_CANDIDATES = ['/usr/bin/pkexec', '/bin/pkexec', '/usr/local/bin/pkexec']
const ENV_CANDIDATES = ['/usr/bin/env', '/bin/env']

export class ElevateError extends Error {
  constructor(
    readonly code: ElevateErrorCode,
    detail: string
  ) {
    super(`${code}: ${detail}`)
  }
}

export interface ElevationDeps {
  /** Absolute path of pkexec, or null when it is not installed. */
  findPkexec?: () => string | null
  /** Binary that runs the helper as node (Electron with ELECTRON_RUN_AS_NODE=1). */
  nodePath?: string
  spawn?: (cmd: string, args: string[]) => ChildProcessWithoutNullStreams
  /** Length of a minute; tests shorten it. */
  minuteMs?: number
}

export interface ElevationService {
  status(): ElevateStatus
  start(minutes: number): Promise<ElevateStatus>
  stop(): ElevateStatus
  run(req: ElevateRunRequest): Promise<ElevateRunResult>
  onChange(listener: (status: ElevateStatus) => void): () => void
  killHelperForTests(): void
}

interface HelperResult {
  type: 'result'
  id: number
  code?: number
  stdout?: string
  stderr?: string
  timedOut?: boolean
  error?: string
}

interface Session {
  proc: ChildProcessWithoutNullStreams
  startedAt: number
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
  pending: Map<number, (res: HelperResult | null) => void>
}

const INACTIVE: ElevateStatus = { active: false, startedAt: null, expiresAt: null }

function firstExisting(paths: string[]): string | null {
  return paths.find((p) => fs.existsSync(p)) ?? null
}

function validMinutes(m: unknown): m is number {
  return typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= MAX_SESSION_MINUTES
}

function validate(req: ElevateRunRequest): { cmd: string; args: string[]; timeoutMs: number } {
  const ok = (s: unknown): s is string =>
    typeof s === 'string' && s.length <= MAX_ARG_LENGTH && !s.includes('\0')
  if (!req || !ok(req.cmd) || req.cmd.trim() === '') {
    throw new ElevateError('invalid', 'cmd must be a non-empty string')
  }
  if (!Array.isArray(req.args) || req.args.length > MAX_ARGS || !req.args.every(ok)) {
    throw new ElevateError('invalid', 'args must be an array of strings')
  }
  const secs =
    typeof req.timeoutSecs === 'number' && req.timeoutSecs > 0
      ? Math.min(req.timeoutSecs, MAX_RUN_SECS)
      : DEFAULT_RUN_SECS
  return { cmd: req.cmd, args: [...req.args], timeoutMs: Math.round(secs * 1000) }
}

/** Kill that tolerates EPERM (a process that became root cannot be signalled). */
function tryKill(proc: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  try {
    proc.kill(signal)
  } catch {
    // ignored
  }
}

function collect(stream: NodeJS.ReadableStream): () => string {
  const chunks: Buffer[] = []
  let size = 0
  stream.on('data', (c: Buffer) => {
    if (size >= MAX_OUTPUT) return
    chunks.push(c)
    size += c.length
  })
  return () => Buffer.concat(chunks).toString('utf8')
}

function startError(code: number | null): ElevateError {
  if (code === 126) return new ElevateError('dismissed', 'password dialog dismissed')
  if (code === 127) return new ElevateError('denied', 'not authorized')
  return new ElevateError('failed', `admin helper exited with code ${code}`)
}

export function createElevationService(deps: ElevationDeps = {}): ElevationService {
  const findPkexec = deps.findPkexec ?? (() => firstExisting(PKEXEC_CANDIDATES))
  const nodePath = deps.nodePath ?? process.execPath
  const spawn =
    deps.spawn ?? ((cmd: string, args: string[]) => nodeSpawn(cmd, args, { stdio: 'pipe' }))
  const minuteMs = deps.minuteMs ?? 60_000

  let session: Session | null = null
  let starting: Promise<ElevateStatus> | null = null
  let startingProc: ChildProcessWithoutNullStreams | null = null
  let nextId = 1
  const listeners = new Set<(s: ElevateStatus) => void>()

  const snapshot = (): ElevateStatus =>
    session
      ? { active: true, startedAt: session.startedAt, expiresAt: session.expiresAt }
      : { ...INACTIVE }

  function emit(): void {
    const s = snapshot()
    for (const l of listeners) {
      try {
        l(s)
      } catch {
        // a listener must not break the session
      }
    }
  }

  function send(proc: ChildProcessWithoutNullStreams, msg: unknown): void {
    if (proc.stdin.writable) proc.stdin.write(JSON.stringify(msg) + '\n')
  }

  function end(s: Session): void {
    if (session !== s) return
    session = null
    clearTimeout(s.timer)
    for (const resolve of s.pending.values()) resolve(null)
    s.pending.clear()
    // Closing stdin makes the helper exit; it runs as root, so a signal would be refused.
    s.proc.stdin.end()
    emit()
  }

  function arm(s: Session): void {
    clearTimeout(s.timer)
    s.timer = setTimeout(() => end(s), Math.max(0, s.expiresAt - Date.now()))
    send(s.proc, { type: 'deadline', at: s.expiresAt })
  }

  function launch(pkexec: string, minutes: number): Promise<ElevateStatus> {
    const env = firstExisting(ENV_CANDIDATES) ?? '/usr/bin/env'
    const proc = spawn(pkexec, [env, 'ELECTRON_RUN_AS_NODE=1', nodePath, '-e', HELPER_SOURCE])
    startingProc = proc
    proc.on('error', () => {})
    proc.stdin.on('error', () => {})
    proc.stderr.resume()

    return new Promise<ElevateStatus>((resolve, reject) => {
      let ready = false
      const giveUp = setTimeout(() => {
        tryKill(proc, 'SIGTERM')
        reject(new ElevateError('failed', 'admin helper did not start in time'))
      }, READY_TIMEOUT_MS)

      const lines = createInterface({ input: proc.stdout })
      lines.on('line', (line) => {
        let msg: { type?: string; id?: number }
        try {
          msg = JSON.parse(line)
        } catch {
          return
        }
        if (!ready && msg.type === 'ready') {
          ready = true
          clearTimeout(giveUp)
          startingProc = null
          const now = Date.now()
          const s: Session = {
            proc,
            startedAt: now,
            expiresAt: now + minutes * minuteMs,
            timer: setTimeout(() => {}, 0),
            pending: new Map(),
          }
          session = s
          arm(s)
          emit()
          resolve(snapshot())
          return
        }
        if (msg.type === 'result' && typeof msg.id === 'number') {
          const s = session
          const done = s?.proc === proc ? s.pending.get(msg.id) : undefined
          if (done) {
            s!.pending.delete(msg.id)
            done(msg as HelperResult)
          }
        }
      })

      proc.on('exit', (code) => {
        if (!ready) {
          clearTimeout(giveUp)
          startingProc = null
          reject(startError(code))
          return
        }
        if (session?.proc === proc) end(session)
      })
    })
  }

  async function start(minutes: number): Promise<ElevateStatus> {
    if (!validMinutes(minutes)) {
      throw new ElevateError('invalid', `minutes must be a whole number 1–${MAX_SESSION_MINUTES}`)
    }
    if (starting) {
      await starting.catch(() => {})
      if (!session) return start(minutes)
    }
    if (session) {
      session.expiresAt = Date.now() + minutes * minuteMs
      arm(session)
      emit()
      return snapshot()
    }
    const pkexec = findPkexec()
    if (!pkexec) throw new ElevateError('unavailable', 'pkexec is not installed')
    starting = launch(pkexec, minutes)
    try {
      return await starting
    } finally {
      starting = null
    }
  }

  function stop(): ElevateStatus {
    if (startingProc) tryKill(startingProc, 'SIGTERM')
    if (session) end(session)
    return snapshot()
  }

  function runInSession(
    s: Session,
    r: { cmd: string; args: string[]; timeoutMs: number }
  ): Promise<HelperResult | null> {
    const id = nextId++
    return new Promise((resolve) => {
      s.pending.set(id, resolve)
      send(s.proc, { type: 'run', id, cmd: r.cmd, args: r.args, timeoutMs: r.timeoutMs })
    })
  }

  function runOneShot(
    pkexec: string,
    r: { cmd: string; args: string[]; timeoutMs: number }
  ): Promise<ElevateRunResult> {
    return new Promise((resolve) => {
      const proc = spawn(pkexec, [r.cmd, ...r.args])
      proc.stdin.on('error', () => {})
      proc.stdin.end()
      const out = collect(proc.stdout)
      const err = collect(proc.stderr)
      let timedOut = false
      let done = false
      const finish = (res: ElevateRunResult) => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(res)
      }
      // A command that became root cannot be killed from here: answer the caller anyway.
      const timer = setTimeout(() => {
        timedOut = true
        tryKill(proc, 'SIGKILL')
        finish({ code: 124, stdout: out(), stderr: err(), viaSession: false, timedOut })
      }, r.timeoutMs)
      proc.on('error', (e) =>
        finish({ code: 127, stdout: '', stderr: e.message, viaSession: false })
      )
      proc.on('close', (code, signal) =>
        finish({
          code: code ?? (signal ? 137 : 1),
          stdout: out(),
          stderr: err(),
          viaSession: false,
          ...(timedOut ? { timedOut } : {}),
        })
      )
    })
  }

  async function run(req: ElevateRunRequest): Promise<ElevateRunResult> {
    const r = validate(req)
    const s = session
    if (s && Date.now() < s.expiresAt) {
      const res = await runInSession(s, r)
      if (res && !res.error) {
        return {
          code: res.code ?? 1,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
          viaSession: true,
          ...(res.timedOut ? { timedOut: true } : {}),
        }
      }
      // The session ended under the command before it started: ask as usual.
    }
    const pkexec = findPkexec()
    if (!pkexec) throw new ElevateError('unavailable', 'pkexec is not installed')
    return runOneShot(pkexec, r)
  }

  return {
    status: () => {
      if (session && Date.now() >= session.expiresAt) end(session)
      return snapshot()
    },
    start,
    stop,
    run,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    killHelperForTests() {
      if (session) tryKill(session.proc, 'SIGKILL')
    },
  }
}

let shared: ElevationService | null = null

/** The kernel's one elevation service (one admin session for every extension). */
export function getElevationService(): ElevationService {
  shared ??= createElevationService()
  return shared
}
