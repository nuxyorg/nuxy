/**
 * Owns the local llama-server: loads the model when the launcher is in use,
 * unloads it (frees VRAM) after a quiet period.
 *
 * Lifecycle: stopped → starting → ready → (idle) stopped; a failed start goes
 * to `failed` and is retried by `warm()` only after `RETRY_AFTER_FAILURE_MS`
 * (a route request retries at once). With `serverUrl` set the server is
 * someone else's: it is health-checked, never spawned or killed.
 */
import type { SpawnHandle } from '@nuxyorg/core'
import type { OrchestratorConfig, ServerState, ServerStatus } from '../types.ts'
import type { FetchFn } from './llm.ts'

export const HEALTH_POLL_MS = 200
export const HEALTH_TIMEOUT_MS = 1500
export const RETRY_AFTER_FAILURE_MS = 30_000
/** Bytes of server output kept for the error message of a failed start. */
const OUTPUT_TAIL = 4000

/**
 * Runs llama-server as a child of `sh`, and kills it when Nuxy's process goes
 * away without stopping it (crash, kill -9): otherwise the orphaned server
 * would keep the model in VRAM. SIGTERM to `sh` stops the server too. The
 * program and its arguments arrive as `$0 "$@"`, never parsed by the shell.
 */
export const WATCHDOG_SCRIPT = [
  '"$0" "$@" 2>&1 &',
  'pid=$!',
  'trap \'kill "$pid" 2>/dev/null; wait "$pid"; exit 0\' TERM INT HUP',
  'parent=$PPID',
  'while kill -0 "$pid" 2>/dev/null; do',
  '  kill -0 "$parent" 2>/dev/null || { kill "$pid" 2>/dev/null; wait "$pid"; exit 0; }',
  '  sleep 1 & wait $!',
  'done',
  'wait "$pid"',
].join('\n')

export interface ServerDeps {
  spawn: (cmd: string, args: string[]) => SpawnHandle
  fetch: FetchFn
  log: { info: (msg: string) => void; warn: (msg: string) => void; error: (msg: string) => void }
  now?: () => number
}

/** A file path (`/…`, `….gguf`) is loaded with `-m`; anything else is a Hugging Face `repo:quant`. */
export function isModelPath(model: string): boolean {
  return model.startsWith('/') || model.toLowerCase().endsWith('.gguf')
}

export function serverArgs(config: OrchestratorConfig, offline: boolean): string[] {
  const path = isModelPath(config.model)
  return [
    '--host',
    '127.0.0.1',
    '--port',
    String(config.port),
    ...(path ? ['-m', config.model] : ['-hf', config.model]),
    // All layers on the GPU; routing prompts are ~1.5k tokens, one request at a time.
    '-ngl',
    '99',
    '-c',
    '4096',
    '-np',
    '1',
    '--jinja',
    '--no-webui',
    ...(offline && !path ? ['--offline'] : []),
  ]
}

function configKey(c: OrchestratorConfig): string {
  return JSON.stringify([c.binary, c.model, c.port, c.serverUrl])
}

function lastLine(text: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  return lines.at(-1) ?? ''
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class LlamaServer {
  private readonly deps: ServerDeps
  private readonly getConfig: () => Promise<OrchestratorConfig>
  private state: ServerState = 'stopped'
  private baseUrl = ''
  private managed = true
  private error: string | undefined
  private handle: SpawnHandle | null = null
  /** Bumped on every launch and stop: callbacks of an older process are ignored. */
  private gen = 0
  private key = ''
  private starting: Promise<void> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private idleMs = 5 * 60_000
  private failedAt = 0

  constructor(deps: ServerDeps, getConfig: () => Promise<OrchestratorConfig>) {
    this.deps = deps
    this.getConfig = getConfig
  }

  status(): ServerStatus {
    return {
      state: this.state,
      baseUrl: this.baseUrl,
      managed: this.managed,
      ...(this.error ? { error: this.error } : {}),
    }
  }

  /** Launcher activity (shown, typing): load the model if needed, push the unload back. */
  warm(): void {
    this.prepare(false).catch(() => {
      /* logged in prepare/launch; warm is best effort */
    })
  }

  /**
   * Resolves the server URL once the model answers. Rejects after `timeoutMs`
   * (the load goes on in the background) or as soon as the start fails.
   */
  async ensureReady(timeoutMs: number): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('The model is still loading, try again in a moment.')),
        timeoutMs
      )
    })
    try {
      await Promise.race([this.prepare(true), timeout])
      return this.baseUrl
    } finally {
      clearTimeout(timer)
    }
  }

  /** The server stopped answering (seen by a failed request): check it again next time. */
  reportUnreachable(): void {
    if (this.state !== 'ready') return
    if (this.managed) this.stop()
    else this.state = 'stopped'
  }

  stop(): void {
    this.gen++
    this.clearIdle()
    const handle = this.handle
    this.handle = null
    this.starting = null
    if (this.state !== 'failed') this.state = 'stopped'
    if (handle) {
      this.deps.log.info('[AI Orchestrator] Unloading the model')
      handle.kill('SIGTERM')
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async prepare(explicit: boolean): Promise<void> {
    const config = await this.getConfig()
    this.idleMs = config.idleMs
    const key = configKey(config)
    if (this.key && key !== this.key) {
      this.deps.log.info('[AI Orchestrator] Settings changed, restarting the server')
      this.stop()
      this.state = 'stopped'
    }
    this.key = key

    if (config.serverUrl) return this.prepareExternal(config.serverUrl.replace(/\/+$/, ''))

    this.managed = true
    this.touch()
    if (this.state === 'ready') return
    if (this.state === 'starting' && this.starting) return this.starting
    if (
      this.state === 'failed' &&
      !explicit &&
      this.now() - this.failedAt < RETRY_AFTER_FAILURE_MS
    ) {
      throw new Error(this.error ?? 'llama-server failed')
    }
    const gen = ++this.gen
    this.state = 'starting'
    this.error = undefined
    this.baseUrl = `http://127.0.0.1:${config.port}`
    this.deps.log.info(`[AI Orchestrator] Loading ${config.model}`)
    const started = this.launch(config, true, gen)
    this.starting = started
    started.catch(() => {
      /* surfaced through ensureReady / status */
    })
    return started
  }

  private async prepareExternal(url: string): Promise<void> {
    this.managed = false
    this.clearIdle()
    this.baseUrl = url
    if (this.state === 'ready') return
    if (await this.healthy(url)) {
      this.state = 'ready'
      this.error = undefined
      return
    }
    this.state = 'failed'
    this.error = `llama-server at ${url} is not reachable`
    throw new Error(this.error)
  }

  /** Spawns the server and resolves when /health answers; rejects when it exits first. */
  private launch(config: OrchestratorConfig, offline: boolean, gen: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const tryOffline = offline && !isModelPath(config.model)
      const handle = this.deps.spawn('sh', [
        '-c',
        WATCHDOG_SCRIPT,
        config.binary,
        ...serverArgs(config, tryOffline),
      ])
      this.handle = handle
      let output = ''
      let ready = false

      handle.onData((chunk) => {
        output = (output + chunk).slice(-OUTPUT_TAIL)
      })

      handle.onClose((code) => {
        if (gen !== this.gen || this.handle !== handle) {
          reject(new Error('stopped'))
          return
        }
        this.handle = null
        if (ready) {
          this.fail(`llama-server exited unexpectedly (code ${code})`)
          this.deps.log.warn(`[AI Orchestrator] ${this.error}`)
          return
        }
        if (tryOffline) {
          // Not in the Hugging Face cache yet: download it (can take minutes).
          this.deps.log.info(`[AI Orchestrator] ${config.model} is not cached, downloading`)
          this.launch(config, false, gen).then(resolve, reject)
          return
        }
        const message = lastLine(output) || `llama-server exited with code ${code}`
        this.fail(message)
        this.deps.log.error(`[AI Orchestrator] llama-server failed: ${message}`)
        reject(new Error(message))
      })

      void (async () => {
        while (gen === this.gen && this.handle === handle) {
          if (await this.healthy(this.baseUrl)) {
            if (gen !== this.gen || this.handle !== handle) return
            ready = true
            this.state = 'ready'
            this.starting = null
            this.deps.log.info('[AI Orchestrator] Model ready')
            this.touch()
            resolve()
            return
          }
          await sleep(HEALTH_POLL_MS)
        }
      })()
    })
  }

  private fail(message: string): void {
    this.state = 'failed'
    this.error = message
    this.failedAt = this.now()
    this.starting = null
    this.clearIdle()
  }

  private async healthy(url: string): Promise<boolean> {
    try {
      const res = await this.deps.fetch(`${url}/health`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      })
      return res.ok
    } catch {
      return false
    }
  }

  /** (Re)arms the idle unload of a server this extension started. */
  private touch(): void {
    if (!this.managed || (this.state !== 'starting' && this.state !== 'ready')) return
    this.clearIdle()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.state === 'ready' || this.state === 'starting') this.stop()
    }, this.idleMs)
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }
}
