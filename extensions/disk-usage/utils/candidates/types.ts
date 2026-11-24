import type { DirEntry } from '@nuxyorg/core'
import type { CandidateId, CandidateItem, Missing, Plan } from '../../types.ts'
import type { ProjectDirs } from '../projects.ts'

export type { Plan } from '../../types.ts'

/** One command under `timeout`: its output, or the program that is not installed. */
export type Run =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; missing: Missing }

/** What a probe may touch: everything goes through the backend (no raw fs or processes). */
export interface ProbeContext {
  home: string
  /** Epoch ms. */
  now: number
  staleDays: number
  oldDownloadsDays: number
  /** Runs `cmd` under `timeout` (`secs`). */
  run: (cmd: string, args: string[], secs: number) => Promise<Run>
  /** `du -s` of each path; paths that do not exist are left out. */
  sizes: (paths: string[]) => Promise<Map<string, number>>
  exists: (path: string) => Promise<boolean>
  /** Empty when the folder cannot be read. */
  readDir: (path: string) => Promise<DirEntry[]>
  /** The program is on PATH. */
  has: (program: string) => Promise<boolean>
  /** Stale `node_modules` / `target` folders under `$HOME` (one shared scan), or null when it failed. */
  projects: () => Promise<ProjectDirs | null>
}

/** What a plan needs besides the probe. */
export interface PlanContext {
  home: string
  /** Absolute path of `pkexec`, or null when it is not installed. */
  pkexec: string | null
}

export interface ProbeResult {
  /** Bytes the clean-up gets back (an estimate for tool commands). */
  bytes: number
  items?: CandidateItem[]
  detail?: Record<string, string | number>
  /** The tool that cleans this up is not installed (the space is still shown). */
  missing?: Missing
  error?: string
  /** Folders the plan moves to the trash (single-folder candidates). */
  paths?: string[]
}

/** A reclaimable-space plugin: a probe that measures, and a plan that is pure data. */
export interface Candidate {
  id: CandidateId
  /** Time limit of the probe, in seconds (each command it runs uses at most this). */
  limitSecs: number
  /** Items can be cleaned one by one. */
  perItem: boolean
  /** Null when there is nothing to reclaim (or the tool is absent and there is nothing to show). */
  probe: (ctx: ProbeContext) => Promise<ProbeResult | null>
  /** Null when nothing can run (tool missing, no pkexec, unknown items). */
  plan: (probe: ProbeResult, ctx: PlanContext, items?: string[]) => Plan | null
  /** A stronger second clean-up (`docker system prune -a`). */
  altPlan?: (probe: ProbeResult, ctx: PlanContext) => Plan | null
}
