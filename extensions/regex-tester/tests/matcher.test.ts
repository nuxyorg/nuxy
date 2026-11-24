import { describe, it, expect, afterEach } from 'vitest'
import { Worker as NodeWorker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { Matcher, browserWorkerFactory, type WorkerLike } from '../utils/matcher.ts'
import { matchWorkerSource } from '../utils/match-kernel.ts'
import type { MatchRequest } from '../types.ts'

/** A real thread running the same source the renderer puts in a blob URL. */
function nodeWorker(): WorkerLike {
  const shim = `
    const { parentPort } = require('node:worker_threads')
    const self = { postMessage: (m) => parentPort.postMessage(m), onmessage: null }
    parentPort.on('message', (data) => self.onmessage && self.onmessage({ data }))
  `
  const w = new NodeWorker(`${shim}\n${matchWorkerSource()}`, { eval: true })
  const like: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => w.postMessage(m),
    terminate: () => void w.terminate(),
  }
  w.on('message', (data) => like.onmessage?.({ data }))
  w.on('error', (err) => like.onerror?.(err))
  return like
}

const request = (source: string, flags: string, text: string): MatchRequest => ({
  source,
  flags,
  text,
  replacement: null,
  limit: 10_000,
})

const EVIL = request('(a+)+$', '', `${'a'.repeat(40)}b`)

let matcher: Matcher | null = null
afterEach(() => {
  matcher?.dispose()
  matcher = null
})

describe('Matcher (worker)', () => {
  it('runs a pattern in the worker', async () => {
    let created = 0
    matcher = new Matcher(() => (created++, nodeWorker()))
    const out = await matcher.run(request('\\d', 'g', 'a1b2'), 2000)
    expect(out.status).toBe('ok')
    if (out.status === 'ok') expect(out.result.matches.map((m) => m.text)).toEqual(['1', '2'])
    expect(created).toBe(1)
  })

  it('(a+)+$ on aaaa…b reports "too long" within 250 ms, and the UI thread keeps running', async () => {
    let created = 0
    matcher = new Matcher(() => (created++, nodeWorker()))
    // Warm up: the thread is started before the keystroke.
    await matcher.run(request('a', '', 'a'), 2000)
    let ticks = 0
    const timer = setInterval(() => ticks++, 10)
    const t0 = performance.now()
    const out = await matcher.run(EVIL, 200)
    const elapsed = performance.now() - t0
    clearInterval(timer)
    expect(out.status).toBe('timeout')
    expect(elapsed).toBeLessThan(250)
    expect(ticks).toBeGreaterThan(5)

    // The worker was recreated: the next keystroke works.
    const next = await matcher.run(request('b', '', `${'a'.repeat(40)}b`), 2000)
    expect(next.status).toBe('ok')
    expect(created).toBe(2)
  })

  it('a new run cancels the one in flight', async () => {
    matcher = new Matcher(nodeWorker)
    const first = matcher.run(EVIL, 5000)
    const second = matcher.run(request('a', 'g', 'aa'), 2000)
    expect((await first).status).toBe('cancelled')
    expect((await second).status).toBe('ok')
  })

  it('reports a syntax error from the worker', async () => {
    matcher = new Matcher(nodeWorker)
    const out = await matcher.run(request('(', '', 'x'), 2000)
    expect(out.status).toBe('error')
  })
})

describe('Matcher (no worker)', () => {
  it('falls back to the main thread when workers cannot be created', async () => {
    matcher = new Matcher(() => {
      throw new Error('SecurityError')
    })
    const out = await matcher.run(request('a', 'g', 'aa'), 200)
    expect(out.status).toBe('ok')
  })

  it('the fallback refuses patterns the static check flags', async () => {
    matcher = new Matcher(null)
    expect((await matcher.run(EVIL, 200)).status).toBe('unsafe')
  })

  it('a worker that fails to load switches to the fallback', async () => {
    matcher = new Matcher(() => {
      const like: WorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage: () => queueMicrotask(() => like.onerror?.(new Error('load failed'))),
        terminate: () => {},
      }
      return like
    })
    const out = await matcher.run(request('a', 'g', 'aa'), 200)
    expect(out.status).toBe('ok')
    expect(matcher.mode).toBe('main-thread')
  })

  it('browserWorkerFactory is null without Worker / Blob (tests, old runtimes)', () => {
    expect(browserWorkerFactory({})).toBeNull()
  })

  it('browserWorkerFactory loads the source from a blob URL, data: URL when blobs are refused', () => {
    const urls: string[] = []
    class FakeWorker {
      constructor(url: string) {
        urls.push(url)
        if (url.startsWith('blob:')) throw new Error('SecurityError')
      }
      postMessage() {}
      terminate() {}
    }
    const factory = browserWorkerFactory({
      Worker: FakeWorker as never,
      Blob: class {
        constructor(public parts: string[]) {}
      } as never,
      createObjectURL: () => 'blob:null/1234',
    })!
    expect(factory).not.toBeNull()
    factory()
    expect(urls[0]).toBe('blob:null/1234')
    expect(urls[1].startsWith('data:text/javascript')).toBe(true)
  })
})

describe('worker source after the frontend bundler (esbuild, as nuxy-ext:// serves it)', () => {
  it('still runs: the kernel refers to nothing outside itself', async () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const require = createRequire(resolve(here, '../../../src/package.json'))
    /** The part of the esbuild API used here (esbuild is a dependency of src/, not of extensions/). */
    const esbuild = require('esbuild') as {
      build(options: Record<string, unknown>): Promise<{ outputFiles: Array<{ text: string }> }>
    }
    const kernel = resolve(here, '../utils/match-kernel.ts')
    const out = await esbuild.build({
      stdin: {
        // Colliding top-level names make esbuild rename identifiers in the bundle.
        contents: `const runMatch = 1; const kernel = 2; export { matchWorkerSource } from ${JSON.stringify(kernel)}; export const x = runMatch + kernel`,
        resolveDir: here,
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      write: false,
    })
    const code = out.outputFiles[0].text
    const mod = (await import(
      /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
    )) as { matchWorkerSource: () => string }
    const shim = `
      const { parentPort } = require('node:worker_threads')
      const self = { postMessage: (m) => parentPort.postMessage(m), onmessage: null }
      parentPort.on('message', (data) => self.onmessage && self.onmessage({ data }))
    `
    const w = new NodeWorker(`${shim}\n${mod.matchWorkerSource()}`, { eval: true })
    try {
      const reply = await new Promise<{ id: number; result: { matches: Array<{ text: string }> } }>(
        (res, rej) => {
          w.on('message', res)
          w.on('error', rej)
          w.postMessage({ id: 7, req: request('(\\d)', 'g', 'a1b2') })
        }
      )
      expect(reply.id).toBe(7)
      expect(reply.result.matches.map((m) => m.text)).toEqual(['1', '2'])
    } finally {
      await w.terminate()
    }
  })
})
