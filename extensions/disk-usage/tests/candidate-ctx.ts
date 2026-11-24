import { vi } from 'vitest'
import type { DirEntry } from '@nuxyorg/core'
import type { ProbeContext, Run } from '../utils/candidates/types.ts'
import { createProjectScanner } from '../utils/projects.ts'

export const HOME = '/home/user'
export const NOW = Date.UTC(2026, 10, 24)
export const DAY = 86_400_000

type Reply = { stdout?: string; stderr?: string; code?: number }

export interface FakeWorld {
  /** Directory listings. */
  dirs: Record<string, DirEntry[]>
  /** `du -s` sizes. */
  sizes: Record<string, number>
  /** Programs on PATH, each answering by its arguments. */
  programs: Record<string, (args: string[]) => Reply>
}

/** A probe context over a fake machine: nothing touches the real disk. */
export function fakeCtx(world: Partial<FakeWorld> = {}, over: Partial<ProbeContext> = {}) {
  const w: FakeWorld = { dirs: {}, sizes: {}, programs: {}, ...world }
  const calls: Array<{ cmd: string; args: string[]; secs: number }> = []
  const run = vi.fn(async (cmd: string, args: string[], secs: number): Promise<Run> => {
    calls.push({ cmd, args, secs })
    // `env LC_ALL=C prog …`
    if (cmd === 'env') return run(args[1], args.slice(2), secs)
    const h = w.programs[cmd]
    if (!h) return { ok: false, missing: { program: cmd, pkg: cmd } }
    const r = h(args)
    return { ok: true, code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
  })
  const ctx: ProbeContext = {
    home: HOME,
    now: NOW,
    staleDays: 30,
    oldDownloadsDays: 90,
    run,
    sizes: vi.fn(async (paths: string[]) => {
      const m = new Map<string, number>()
      for (const p of paths) if (p in w.sizes) m.set(p, w.sizes[p])
      return m
    }),
    exists: vi.fn(async (p: string) => p in w.sizes || p in w.dirs),
    readDir: vi.fn(async (p: string) => w.dirs[p] ?? []),
    has: vi.fn(async (prog: string) => prog in w.programs),
    projects: () => Promise.resolve({ nodeModules: [], targets: [] }),
    ...over,
  }
  if (!over.projects) ctx.projects = createProjectScanner(ctx)
  return { ctx, calls, world: w }
}

export const dir = (name: string): DirEntry => ({ name, isDir: true })
export const file = (name: string): DirEntry => ({ name, isDir: false })
