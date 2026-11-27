import { describe, it, expect, vi } from 'vitest'
import {
  markCancelled,
  readResults,
  runCheckWaves,
  type RunCheckWavesOptions,
  type CheckDefBase,
  type CheckResultBase,
} from '../check-runner.ts'
import { MissingCommandError } from '../shell-exec.ts'

type Id = 'a' | 'b' | 'c'
type Stage = 'one' | 'two'
interface Result extends CheckResultBase<Id, 'missing' | 'cancelled' | 'note'> {
  extra?: string[]
}
interface Ctx {
  seen: Result[]
}
type Def = CheckDefBase<Result, Stage, Ctx>

const ORDER: readonly Id[] = ['a', 'b', 'c']
const WAVES: readonly (readonly Stage[])[] = [['one'], ['two']]

function run(checks: Def[], extra: Partial<RunCheckWavesOptions<Result, Stage, Ctx>> = {}) {
  return runCheckWaves<Result, Stage, Ctx>({
    checks,
    order: ORDER,
    waves: WAVES,
    signal: new AbortController().signal,
    context: (results) => ({ seen: results }),
    ...extra,
  })
}

describe('readResults', () => {
  const results: Result[] = [
    { id: 'a', status: 'pass', details: { n: 3, s: 'x', empty: '', nan: Number.NaN, b: true } },
  ]
  const r = readResults(results)

  it('reads results by id', () => {
    expect(r.get('a')?.status).toBe('pass')
    expect(r.status('b')).toBeUndefined()
  })

  it('reads typed details', () => {
    expect(r.num('a', 'n')).toBe(3)
    expect(r.num('a', 'nan')).toBeNull()
    expect(r.num('a', 's')).toBeNull()
    expect(r.str('a', 's')).toBe('x')
    expect(r.str('a', 'empty')).toBeNull()
    expect(r.detail('a', 'b')).toBe(true)
  })
})

describe('runCheckWaves', () => {
  it('returns results in display order and copies non-empty extra fields', async () => {
    const results = await run([
      { id: 'c', stage: 'two', run: async () => ({ status: 'pass', details: {}, extra: ['x'] }) },
      {
        id: 'a',
        stage: 'one',
        run: async () => ({ status: 'warn', details: { k: 1 }, extra: [] }),
      },
    ])
    expect(results).toStrictEqual([
      { id: 'a', status: 'warn', details: { k: 1 } },
      { id: 'c', status: 'pass', details: {}, extra: ['x'] },
    ])
  })

  it('runs waves in order and gives later checks the earlier results', async () => {
    let seenByB: Result[] = []
    await run([
      { id: 'a', stage: 'one', run: async () => ({ status: 'pass', details: {} }) },
      {
        id: 'b',
        stage: 'two',
        run: async (ctx) => {
          seenByB = ctx.seen
          return { status: 'pass', details: {} }
        },
      },
    ])
    expect(seenByB.find((r) => r.id === 'a')?.status).toBe('pass')
  })

  it('waits for deps inside a wave', async () => {
    const log: string[] = []
    await run([
      {
        id: 'a',
        stage: 'one',
        run: async () => {
          await new Promise((r) => setTimeout(r, 5))
          log.push('a')
          return { status: 'pass', details: {} }
        },
      },
      {
        id: 'b',
        stage: 'one',
        deps: ['a'],
        run: async () => {
          log.push('b')
          return { status: 'pass', details: {} }
        },
      },
    ])
    expect(log).toEqual(['a', 'b'])
  })

  it('skips a check whose skip() gives a reason', async () => {
    const runB = vi.fn()
    const results = await run([{ id: 'b', stage: 'one', skip: () => 'note', run: runB }])
    expect(runB).not.toHaveBeenCalled()
    expect(results[0]).toStrictEqual({ id: 'b', status: 'skipped', reason: 'note', details: {} })
  })

  it('skips on a missing program and fails on any other error', async () => {
    const results = await run([
      {
        id: 'a',
        stage: 'one',
        run: async () => {
          throw new MissingCommandError('dig')
        },
      },
      {
        id: 'b',
        stage: 'one',
        run: async () => {
          throw new Error('boom')
        },
      },
    ])
    expect(results).toStrictEqual([
      { id: 'a', status: 'skipped', reason: 'missing', details: { missing: 'dig' } },
      { id: 'b', status: 'fail', details: {}, error: 'boom' },
    ])
  })

  it('reports copies of all results on every change, starting with all running', async () => {
    const updates: Result[][] = []
    await run([{ id: 'a', stage: 'one', run: async () => ({ status: 'pass', details: {} }) }], {
      onUpdate: (r: Result[]) => updates.push(r),
    })
    expect(updates[0]).toEqual([{ id: 'a', status: 'running', details: {} }])
    expect(updates.at(-1)).toEqual([{ id: 'a', status: 'pass', details: {} }])
  })

  it('rejects with an AbortError when cancelled', async () => {
    const ctl = new AbortController()
    const p = run(
      [
        {
          id: 'a',
          stage: 'one',
          run: async () => {
            ctl.abort()
            return { status: 'pass', details: {} }
          },
        },
      ],
      { signal: ctl.signal }
    )
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('markCancelled', () => {
  it('skips the checks still running, as cancelled', () => {
    const results: Result[] = [
      { id: 'a', status: 'pass', details: {} },
      { id: 'b', status: 'running', details: {} },
    ]
    expect(markCancelled(results)).toEqual([
      { id: 'a', status: 'pass', details: {} },
      { id: 'b', status: 'skipped', reason: 'cancelled', details: {} },
    ])
  })
})
