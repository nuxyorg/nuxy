/**
 * Asks the model which tool a text needs and turns the pick into a provider
 * query. Shared by the typing suggestions (`eval`) and Enter (`route`):
 * answers are cached per text, so Enter after a pause does not ask again, and
 * a newer suggestion aborts the one still running (llama-server then drops
 * it instead of queueing the next keystroke behind it).
 */
import type { ToolName } from '../types.ts'
import { chatCompletion, pickTool, type FetchFn } from './llm.ts'
import { numbersToDigits } from './numbers.ts'
import { buildRequest } from './prompt.ts'
import { buildQuery, isToolName } from './tools.ts'

export const CACHE_SIZE = 64

export interface Resolved {
  tool: ToolName
  query: string
}

export interface ResolveOptions {
  readyTimeoutMs: number
  chatTimeoutMs: number
  /** Abort the previous superseding request (typing: only the latest text matters). */
  supersede?: boolean
}

export interface ResolverDeps {
  server: { ensureReady: (timeoutMs: number) => Promise<string>; reportUnreachable: () => void }
  fetch: FetchFn
  log: { info: (msg: string) => void; warn: (msg: string) => void; error: (msg: string) => void }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

export class Resolver {
  private readonly deps: ResolverDeps
  private readonly cache = new Map<string, Resolved | null>()
  private readonly pending = new Map<string, Promise<Resolved | null>>()
  private superseding: AbortController | null = null

  constructor(deps: ResolverDeps) {
    this.deps = deps
  }

  /** Resolves null for "no tool"; throws when the model could not be asked (not cached). */
  resolve(rawText: string, opts: ResolveOptions): Promise<Resolved | null> {
    const text = rawText.trim()
    if (this.cache.has(text)) return Promise.resolve(this.cache.get(text) ?? null)
    const running = this.pending.get(text)
    if (running) return running

    let controller: AbortController | undefined
    if (opts.supersede) {
      this.superseding?.abort()
      controller = new AbortController()
      this.superseding = controller
    }
    const promise = this.ask(text, opts, controller?.signal).finally(() => {
      this.pending.delete(text)
      if (controller && this.superseding === controller) this.superseding = null
    })
    this.pending.set(text, promise)
    return promise
  }

  private async ask(
    text: string,
    opts: ResolveOptions,
    signal: AbortSignal | undefined
  ): Promise<Resolved | null> {
    const baseUrl = await this.deps.server.ensureReady(opts.readyTimeoutMs)
    signal?.throwIfAborted()
    let picked = null
    try {
      picked = pickTool(
        await chatCompletion(
          this.deps.fetch,
          baseUrl,
          buildRequest(numbersToDigits(text)),
          opts.chatTimeoutMs,
          signal
        )
      )
    } catch (err) {
      if (!/HTTP 5\d\d/.test(message(err))) {
        if (err instanceof TypeError) this.deps.server.reportUnreachable()
        throw err
      }
      // The model wrote a tool call llama-server could not parse: same as no tool.
      this.deps.log.warn(`[AI Orchestrator] Unusable model answer: ${message(err)}`)
    }

    let resolved: Resolved | null = null
    const tool = picked?.name
    if (picked && tool && isToolName(tool)) {
      const query = buildQuery(tool, picked.args)
      // A query equal to the typed text would only show what is already there.
      if (query && query.toLocaleLowerCase() !== text.toLocaleLowerCase())
        resolved = { tool, query }
    }
    this.deps.log.info(
      `[AI Orchestrator] "${text}" → ${resolved ? `${resolved.tool}: ${resolved.query}` : 'no tool'}`
    )
    this.remember(text, resolved)
    return resolved
  }

  private remember(text: string, value: Resolved | null): void {
    this.cache.delete(text)
    this.cache.set(text, value)
    if (this.cache.size > CACHE_SIZE) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
  }
}
