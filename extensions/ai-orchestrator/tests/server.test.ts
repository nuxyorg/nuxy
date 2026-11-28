/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SpawnHandle } from '@nuxyorg/core'
import { LlamaServer, serverArgs, WATCHDOG_SCRIPT } from '../utils/server.ts'
import type { OrchestratorConfig } from '../types.ts'

const CONFIG: OrchestratorConfig = {
  model: 'Qwen/Qwen3-1.7B-GGUF:Q8_0',
  binary: 'llama-server',
  port: 39281,
  serverUrl: '',
  idleMs: 5 * 60_000,
  fallback: 'none',
}

interface FakeProc {
  cmd: string
  args: string[]
  emit: (chunk: string) => void
  close: (code: number | null) => void
  kill: ReturnType<typeof vi.fn>
}

function setup(config: Partial<OrchestratorConfig> = {}) {
  const procs: FakeProc[] = []
  let healthy = false
  const spawn = vi.fn((cmd: string, args: string[]): SpawnHandle => {
    let onData: (c: string) => void = () => {}
    let onClose: (c: number | null) => void = () => {}
    const proc: FakeProc = {
      cmd,
      args,
      emit: (c) => onData(c),
      close: (c) => onClose(c),
      kill: vi.fn(() => onClose(null)),
    }
    procs.push(proc)
    return {
      onData: (h) => (onData = h),
      onClose: (h) => (onClose = h),
      kill: proc.kill,
    }
  })
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/health') && healthy) return new Response('{"status":"ok"}', { status: 200 })
    throw new Error('ECONNREFUSED')
  })
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const cfg = { ...CONFIG, ...config }
  const server = new LlamaServer({ spawn, fetch, log }, async () => cfg)
  return {
    server,
    spawn,
    fetch,
    procs,
    log,
    cfg,
    setHealthy: (v: boolean) => {
      healthy = v
    },
  }
}

/** Lets pending promises and the given amount of fake time run. */
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('serverArgs', () => {
  it('loads a Hugging Face model offline on localhost with one slot', () => {
    expect(serverArgs(CONFIG, true)).toEqual([
      '--host',
      '127.0.0.1',
      '--port',
      '39281',
      '-hf',
      'Qwen/Qwen3-1.7B-GGUF:Q8_0',
      '-ngl',
      '99',
      '-c',
      '4096',
      '-np',
      '1',
      '--jinja',
      '--no-webui',
      '--offline',
    ])
  })

  it('uses -m for a .gguf path and never adds --offline to it', () => {
    const args = serverArgs({ ...CONFIG, model: '/models/q.gguf' }, true)
    expect(args).toContain('-m')
    expect(args).toContain('/models/q.gguf')
    expect(args).not.toContain('-hf')
    expect(args).not.toContain('--offline')
  })
})

describe('LlamaServer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts nothing until asked', () => {
    const { spawn, server } = setup()
    expect(spawn).not.toHaveBeenCalled()
    expect(server.status().state).toBe('stopped')
  })

  it('warm() spawns llama-server behind the parent-death watchdog', async () => {
    const { server, spawn, procs } = setup()
    server.warm()
    await advance(0)
    expect(spawn).toHaveBeenCalledOnce()
    expect(procs[0].cmd).toBe('sh')
    expect(procs[0].args.slice(0, 3)).toEqual(['-c', WATCHDOG_SCRIPT, 'llama-server'])
    expect(procs[0].args).toContain('--offline')
    expect(server.status().state).toBe('starting')
  })

  it('becomes ready once /health answers, and warm() does not spawn twice', async () => {
    const { server, spawn, setHealthy } = setup()
    server.warm()
    await advance(1000)
    server.warm()
    setHealthy(true)
    await advance(500)
    expect(server.status()).toMatchObject({
      state: 'ready',
      baseUrl: 'http://127.0.0.1:39281',
      managed: true,
    })
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('ensureReady() resolves the base URL when the model is loaded', async () => {
    const { server, setHealthy } = setup()
    const ready = server.ensureReady(10_000)
    await advance(300)
    setHealthy(true)
    await advance(500)
    await expect(ready).resolves.toBe('http://127.0.0.1:39281')
  })

  it('ensureReady() gives up after its timeout but keeps loading in the background', async () => {
    const { server, procs } = setup()
    const ready = server.ensureReady(2000)
    const settled = expect(ready).rejects.toThrow(/still loading/)
    await advance(2500)
    await settled
    expect(server.status().state).toBe('starting')
    expect(procs[0].kill).not.toHaveBeenCalled()
  })

  it('unloads after the idle time and starts again on the next warm()', async () => {
    const { server, spawn, procs, setHealthy } = setup({ idleMs: 60_000 })
    server.warm()
    setHealthy(true)
    await advance(500)
    expect(server.status().state).toBe('ready')
    await advance(59_000)
    expect(procs[0].kill).not.toHaveBeenCalled()
    await advance(2000)
    expect(procs[0].kill).toHaveBeenCalledWith('SIGTERM')
    expect(server.status().state).toBe('stopped')

    setHealthy(false)
    server.warm()
    await advance(500)
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('every warm() pushes the idle unload back', async () => {
    const { server, procs, setHealthy } = setup({ idleMs: 60_000 })
    server.warm()
    setHealthy(true)
    await advance(500)
    for (let i = 0; i < 5; i++) {
      await advance(40_000)
      server.warm()
    }
    expect(procs[0].kill).not.toHaveBeenCalled()
  })

  it('retries online once when the offline start fails (model not cached yet)', async () => {
    const { server, spawn, procs, setHealthy } = setup()
    server.warm()
    await advance(100)
    procs[0].emit('error: model not found in cache (offline mode)\n')
    procs[0].close(1)
    await advance(100)
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(procs[1].args).not.toContain('--offline')
    setHealthy(true)
    await advance(500)
    expect(server.status().state).toBe('ready')
  })

  it('reports a failure with the last output line and backs off warm() retries', async () => {
    const { server, spawn, procs } = setup({ model: '/models/missing.gguf' })
    server.warm()
    await advance(100)
    procs[0].emit('loading...\nerror: failed to open /models/missing.gguf\n')
    procs[0].close(1)
    await advance(100)
    expect(server.status()).toMatchObject({
      state: 'failed',
      error: 'error: failed to open /models/missing.gguf',
    })
    server.warm()
    await advance(100)
    expect(spawn).toHaveBeenCalledOnce()
    await advance(31_000)
    server.warm()
    await advance(100)
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('ensureReady() rejects with the failure instead of waiting out its timeout', async () => {
    const { server, procs } = setup({ model: '/models/missing.gguf' })
    const ready = server.ensureReady(10_000)
    const settled = expect(ready).rejects.toThrow(/failed to open/)
    await advance(100)
    procs[0].emit('error: failed to open /models/missing.gguf\n')
    procs[0].close(1)
    await advance(100)
    await settled
  })

  it('notices a crash after it was ready', async () => {
    const { server, procs, setHealthy, log } = setup()
    server.warm()
    setHealthy(true)
    await advance(500)
    setHealthy(false)
    procs[0].close(139)
    expect(server.status().state).toBe('failed')
    expect(log.warn).toHaveBeenCalled()
  })

  it('restarts when the model or port setting changes', async () => {
    const { server, spawn, procs, setHealthy, cfg } = setup()
    server.warm()
    setHealthy(true)
    await advance(500)
    cfg.model = 'Qwen/Qwen3-8B-GGUF:Q4_K_M'
    server.warm()
    await advance(100)
    expect(procs[0].kill).toHaveBeenCalledWith('SIGTERM')
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(procs[1].args).toContain('Qwen/Qwen3-8B-GGUF:Q4_K_M')
  })

  it('stop() kills a managed server', async () => {
    const { server, procs, setHealthy } = setup()
    server.warm()
    setHealthy(true)
    await advance(500)
    server.stop()
    expect(procs[0].kill).toHaveBeenCalledWith('SIGTERM')
    expect(server.status().state).toBe('stopped')
  })

  describe('with an external serverUrl', () => {
    it('never spawns or unloads, only checks health', async () => {
      const { server, spawn, setHealthy } = setup({
        serverUrl: 'http://127.0.0.1:8080/',
        idleMs: 1000,
      })
      setHealthy(true)
      await expect(server.ensureReady(1000)).resolves.toBe('http://127.0.0.1:8080')
      expect(server.status()).toMatchObject({ state: 'ready', managed: false })
      await advance(5000)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('fails clearly when the external server is down', async () => {
      const { server } = setup({ serverUrl: 'http://127.0.0.1:8080' })
      const ready = server.ensureReady(1000)
      const settled = expect(ready).rejects.toThrow(/not reachable/)
      await advance(1500)
      await settled
    })
  })
})
