/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi } from 'vitest'
import { route, READY_TIMEOUT_MS } from '../utils/route.ts'
import type { Resolved } from '../utils/resolver.ts'
import type { OrchestratorConfig } from '../types.ts'

const CONFIG: OrchestratorConfig = {
  model: 'Qwen/Qwen3-1.7B-GGUF:Q8_0',
  binary: 'llama-server',
  port: 39281,
  serverUrl: '',
  idleMs: 300_000,
  fallback: 'none',
}

function setup(resolved: Resolved | null | Error, config: Partial<OrchestratorConfig> = {}) {
  const resolver = {
    resolve: vi.fn(async () => {
      if (resolved instanceof Error) throw resolved
      return resolved
    }),
  }
  return { resolver, getConfig: async () => ({ ...CONFIG, ...config }) }
}

describe('route', () => {
  it('answers with the provider query to put in the omnibar', async () => {
    const { resolver, getConfig } = setup({ tool: 'calculate', query: '8*84' })
    expect(await route('8 kere 84 kaç eder?', resolver, getConfig)).toEqual({
      ok: true,
      data: { query: '8*84', tool: 'calculate' },
    })
    expect(resolver.resolve).toHaveBeenCalledWith(
      '8 kere 84 kaç eder?',
      expect.objectContaining({ readyTimeoutMs: READY_TIMEOUT_MS })
    )
  })

  it('keeps the whole route under the shell IPC timeout', () => {
    expect(READY_TIMEOUT_MS).toBeLessThan(15_000)
  })

  it('rejects empty text without asking the model', async () => {
    const { resolver, getConfig } = setup(null)
    expect(await route('   ', resolver, getConfig)).toEqual({ ok: false, error: 'Empty query' })
    expect(resolver.resolve).not.toHaveBeenCalled()
  })

  it('returns no route when no tool fits and the fallback is none', async () => {
    const { resolver, getConfig } = setup(null)
    expect(await route('selam', resolver, getConfig)).toEqual({ ok: true, data: null })
  })

  it('opens Ollama with the original text when that fallback is chosen', async () => {
    const { resolver, getConfig } = setup(null, { fallback: 'ollama' })
    expect(await route('bana bir şiir yaz', resolver, getConfig)).toEqual({
      ok: true,
      data: { toolCalled: 'com.nuxy.ollama', initialQuery: 'bana bir şiir yaz' },
    })
  })

  it('returns the error when the model cannot answer', async () => {
    const { resolver, getConfig } = setup(new Error('The model is still loading'))
    expect(await route('merhaba', resolver, getConfig)).toEqual({
      ok: false,
      error: 'The model is still loading',
    })
  })
})
