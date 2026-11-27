// cspell:words bağlantı netw
import { describe, it, expect, vi } from 'vitest'
import { createHistoryStore, createRunSession, keywordMatcher } from '../run-session.ts'
import type { RunSnapshotBase } from '../run-session.ts'

interface Snap extends RunSnapshotBase {
  value: number
  live: number | null
}

const logger = { warn: vi.fn() }
const flush = () => new Promise((r) => setTimeout(r, 0))

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createRunSession', () => {
  it('starts a run, lets the work update it, and marks it done', async () => {
    const gate = deferred<void>()
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      now: () => 10,
      fresh: () => ({ value: 0, live: null }),
      work: async ({ update }) => {
        update({ live: 5 })
        await gate.promise
        return { patch: { value: 42, live: null } }
      },
    })
    const started = session.start()
    expect(started).toMatchObject({ status: 'running', value: 0, startedAt: 10, finishedAt: null })
    await flush()
    expect(session.snapshot()?.live).toBe(5)
    gate.resolve()
    await flush()
    expect(session.snapshot()).toMatchObject({ status: 'done', value: 42, finishedAt: 10 })
  })

  it('returns the running run instead of starting a second one', () => {
    const work = vi.fn(() => new Promise<never>(() => undefined))
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: null }),
      work,
    })
    const a = session.start()
    const b = session.start()
    expect(b).toBe(a)
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('passes the start argument to the work', async () => {
    const work = vi.fn(async (_ctx: unknown, _arg: boolean) => ({ patch: {} }))
    const session = createRunSession<Snap, boolean>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: null }),
      work,
    })
    session.start(true)
    await flush()
    expect(work.mock.calls[0][1]).toBe(true)
  })

  it('runs afterDone with the finished run; a failure there fails the run', async () => {
    const afterDone = vi.fn(async (run: Snap) => {
      expect(run.status).toBe('done')
      throw new Error('disk full')
    })
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: null }),
      work: async () => ({ patch: { value: 1 }, afterDone }),
    })
    session.start()
    await flush()
    expect(afterDone).toHaveBeenCalled()
    expect(session.snapshot()).toMatchObject({ status: 'error', error: 'disk full' })
  })

  it('cancels: aborts the work, applies the cancel patch, ignores late results', async () => {
    const gate = deferred<void>()
    let signal: AbortSignal | null = null
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: 3 }),
      work: async (ctx) => {
        signal = ctx.signal
        await gate.promise
        ctx.update({ value: 99 })
        return { patch: { value: 100 } }
      },
      onCancel: () => ({ live: null }),
    })
    session.start()
    const cancelled = session.cancel()
    expect(cancelled).toMatchObject({ status: 'cancelled', live: null })
    expect(signal!.aborted).toBe(true)
    gate.resolve()
    await flush()
    expect(session.snapshot()).toMatchObject({ status: 'cancelled', value: 0 })
  })

  it('cancel without a running run returns null', () => {
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: null }),
      work: async () => ({ patch: {} }),
    })
    expect(session.cancel()).toBeNull()
  })

  it('marks a failed run as error with the error patch, and logs it', async () => {
    logger.warn.mockClear()
    const session = createRunSession<Snap, void>({
      tag: 'test',
      logger,
      fresh: () => ({ value: 0, live: 3 }),
      work: async () => {
        throw new Error('nope')
      },
      onError: { live: null },
    })
    session.start()
    await flush()
    expect(session.snapshot()).toMatchObject({ status: 'error', error: 'nope', live: null })
    expect(logger.warn).toHaveBeenCalledWith('test: run failed: nope')
  })
})

describe('createHistoryStore', () => {
  interface Entry {
    at: number
  }
  const isEntry = (x: unknown): x is Entry =>
    !!x && typeof x === 'object' && typeof (x as Entry).at === 'number'

  function storage(initial: unknown) {
    let data = initial
    return {
      read: vi.fn(async () => data),
      write: vi.fn(async (_file: string, value: unknown) => {
        data = value
      }),
    }
  }

  it('loads once, filters bad entries and caches', async () => {
    const s = storage([{ at: 1 }, { nope: true }, null])
    const h = createHistoryStore<Entry>({ storage: s, logger, tag: 't', max: 3, isEntry })
    expect(await h.load()).toEqual([{ at: 1 }])
    await h.load()
    expect(s.read).toHaveBeenCalledTimes(1)
    expect(s.read).toHaveBeenCalledWith('history.json')
  })

  it('treats unreadable or non-array data as empty', async () => {
    const bad = { read: vi.fn(async () => Promise.reject(new Error('x'))), write: vi.fn() }
    expect(
      await createHistoryStore<Entry>({ storage: bad, logger, tag: 't', max: 3, isEntry }).load()
    ).toEqual([])
    const obj = storage({})
    expect(
      await createHistoryStore<Entry>({ storage: obj, logger, tag: 't', max: 3, isEntry }).load()
    ).toEqual([])
  })

  it('adds newest first, keeps at most max, and clears', async () => {
    const s = storage([{ at: 1 }, { at: 2 }])
    const h = createHistoryStore<Entry>({ storage: s, logger, tag: 't', max: 2, isEntry })
    await h.add({ at: 3 })
    expect(s.write).toHaveBeenLastCalledWith('history.json', [{ at: 3 }, { at: 1 }])
    await h.clear()
    expect(await h.load()).toEqual([])
    expect(s.write).toHaveBeenLastCalledWith('history.json', [])
  })
})

describe('keywordMatcher', () => {
  const match = keywordMatcher(['network', 'dns', 'bağlantı'])

  it('matches a whole word or a prefix of 3+ letters, ignoring case and spaces', () => {
    expect(match('DNS')).toBe(true)
    expect(match('  netw ')).toBe(true)
    expect(match('bağ')).toBe(true)
  })

  it('rejects empty text, short prefixes and other words', () => {
    expect(match('')).toBe(false)
    expect(match('ne')).toBe(false)
    expect(match('networks')).toBe(false)
  })
})
