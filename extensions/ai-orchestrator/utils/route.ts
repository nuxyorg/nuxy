/** Enter on text no provider matched: tell the shell where it goes. */
import type { OrchestratorConfig, RouteResult } from '../types.ts'
import type { Resolved, ResolveOptions } from './resolver.ts'

/** The shell's IPC call gives up after 15 s; waiting for the model + one answer stays well under it. */
export const READY_TIMEOUT_MS = 9_000
export const CHAT_TIMEOUT_MS = 5_000
export const OLLAMA_ID = 'com.nuxy.ollama'

export async function route(
  rawText: string,
  resolver: { resolve: (text: string, opts: ResolveOptions) => Promise<Resolved | null> },
  getConfig: () => Promise<OrchestratorConfig>
): Promise<RouteResult> {
  const text = rawText.trim()
  if (!text) return { ok: false, error: 'Empty query' }
  let resolved: Resolved | null
  try {
    resolved = await resolver.resolve(text, {
      readyTimeoutMs: READY_TIMEOUT_MS,
      chatTimeoutMs: CHAT_TIMEOUT_MS,
    })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  if (resolved) return { ok: true, data: { query: resolved.query, tool: resolved.tool } }
  const config = await getConfig()
  if (config.fallback === 'ollama') {
    return { ok: true, data: { toolCalled: OLLAMA_ID, initialQuery: text } }
  }
  return { ok: true, data: null }
}
