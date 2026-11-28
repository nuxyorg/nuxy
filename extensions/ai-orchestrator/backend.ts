import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { Fallback, OrchestratorConfig, RouteResult } from './types.ts'
import { LlamaServer } from './utils/server.ts'
import { route } from './utils/route.ts'
import { Resolver } from './utils/resolver.ts'
import { suggest } from './utils/suggest.ts'

export const DEFAULT_CONFIG: OrchestratorConfig = {
  model: 'Qwen/Qwen3-1.7B-GGUF:Q8_0',
  binary: 'llama-server',
  port: 39281,
  serverUrl: '',
  idleMs: 5 * 60_000,
  fallback: 'none',
}

/** Settings are read again at most this often (eval runs on every keystroke). */
const CONFIG_TTL_MS = 3_000

const FALLBACKS: readonly Fallback[] = ['none', 'ollama']

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}

export async function readConfig(core: CoreContext): Promise<OrchestratorConfig> {
  const read = (key: string) => core.settings.read<unknown>(key).catch(() => null)
  const [model, idleMinutes, fallback, port, binary, serverUrl] = await Promise.all(
    ['model', 'idleMinutes', 'fallback', 'port', 'binary', 'serverUrl'].map(read)
  )
  const minutes = Number(text(idleMinutes))
  const portNumber = Number(text(port))
  const url = text(serverUrl)
  return {
    model: text(model) || DEFAULT_CONFIG.model,
    binary: text(binary) || DEFAULT_CONFIG.binary,
    port:
      Number.isInteger(portNumber) && portNumber > 1023 && portNumber < 65536
        ? portNumber
        : DEFAULT_CONFIG.port,
    serverUrl: /^https?:\/\//.test(url) ? url : DEFAULT_CONFIG.serverUrl,
    idleMs: Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : DEFAULT_CONFIG.idleMs,
    fallback: FALLBACKS.includes(text(fallback) as Fallback)
      ? (text(fallback) as Fallback)
      : DEFAULT_CONFIG.fallback,
  }
}

function cachedConfig(core: CoreContext): () => Promise<OrchestratorConfig> {
  let cached: { at: number; value: Promise<OrchestratorConfig> } | null = null
  return () => {
    if (!cached || Date.now() - cached.at > CONFIG_TTL_MS)
      cached = { at: Date.now(), value: readConfig(core) }
    return cached.value
  }
}

export function register(core: CoreContext): void {
  const getConfig = cachedConfig(core)
  const log = {
    info: (msg: string) => core.logger.info(msg),
    warn: (msg: string) => core.logger.warn(msg),
    error: (msg: string) => core.logger.error(msg),
  }
  const fetchImpl = (url: string, init: RequestInit) => fetch(url, init)
  const server = new LlamaServer(
    { spawn: (cmd, args) => core.shell.spawn(cmd, args), fetch: fetchImpl, log },
    getConfig
  )
  const resolver = new Resolver({ server, fetch: fetchImpl, log })
  const routeText = (text: string): Promise<RouteResult> => route(text, resolver, getConfig)

  core.registry.registerOrchestrator(async (rawText: string) => {
    await routeText(rawText)
  })
  // As a provider it hears the launcher: the shell calls `eval` when the home
  // page shows (glance) and while the user types. Every call loads the model if
  // needed and pushes the idle unload back. For a typed sentence it also asks
  // the model and shows the routed provider's result as the top card.
  core.registry.registerProvider({ name: 'ai-orchestrator' })

  core.ipc.handle(
    'eval',
    async (payload: unknown) => {
      server.warm()
      const p = payload as { text?: unknown; glance?: unknown } | null
      if (p?.glance || typeof p?.text !== 'string') return { items: [] }
      const items = await suggest(p.text, {
        resolver,
        invoke: (id, channel, data) => core.extensions.invoke(id, channel, data),
        log,
      })
      return { items }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'route',
    async (payload: unknown): Promise<RouteResult> => {
      const value = (payload as { text?: unknown } | null)?.text
      return routeText(typeof value === 'string' ? value : '')
    },
    { expose: 'public' }
  )

  core.ipc.handle('status', async () => server.status())
}
