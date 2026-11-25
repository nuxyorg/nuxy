import type { Grade } from '../shared/measure.ts'

/** Checks in display order. */
export const CHECK_IDS = [
  'thermals',
  'fans',
  'battery',
  'drives',
  'capacity',
  'raid',
  'ecc',
  'hardwareErrors',
  'firmware',
] as const

export type CheckId = (typeof CHECK_IDS)[number]

/** Stages run one after another; checks in one stage run in parallel. */
export type Stage = 'sensors' | 'storage' | 'system'

export type CheckStatus = 'running' | 'pass' | 'warn' | 'fail' | 'skipped'

/**
 * Why a check was skipped, or a note on its status:
 * - `missing`: a program is not installed (`details.missing` names it)
 * - `needsPrivileges`: SMART needs root / pkexec
 * - `noHardware`: no battery / fans / md / EDAC on this machine
 * - `cancelled`: the run was stopped
 */
export type CheckReason = 'missing' | 'needsPrivileges' | 'noHardware' | 'cancelled'

export type DetailValue = string | number | boolean | null

export interface CheckResult {
  id: CheckId
  status: CheckStatus
  details: Record<string, DetailValue>
  reason?: CheckReason
  error?: string
}

export type RuleId =
  | 'driveFailing'
  | 'raidDegraded'
  | 'thermalCritical'
  | 'eccUncorrected'
  | 'hardwareErrors'
  | 'fansStopped'
  | 'batteryWorn'
  | 'capacityTight'
  | 'firmwareStale'
  | 'someWarned'
  | 'healthy'

export type NextStep =
  | { kind: 'openTool'; toolId: string; query: string }
  | { kind: 'copyCommand'; command: string }

export interface Verdict {
  rule: RuleId
  params: Record<string, string | number>
  nextStep?: NextStep
}

export interface HealthScore {
  /** 0…100 */
  overall: number
  grade: Grade
}

export interface RunSnapshot {
  status: 'running' | 'done' | 'cancelled' | 'error'
  results: CheckResult[]
  verdict: Verdict | null
  score: HealthScore | null
  startedAt: number
  finishedAt: number | null
  error: string | null
}

export interface HistoryEntry {
  at: number
  score: HealthScore
  rule: RuleId
  params: Record<string, string | number>
}

export interface StatusResult {
  run: RunSnapshot | null
  history: HistoryEntry[]
}

export interface HealthSettings {
  keepHistory: boolean
  capacityWarnPct: number
}

export const DEFAULT_SETTINGS: HealthSettings = {
  keepHistory: true,
  capacityWarnPct: 90,
}

export const STAGE_OF: Record<CheckId, Stage> = {
  thermals: 'sensors',
  fans: 'sensors',
  battery: 'sensors',
  drives: 'storage',
  capacity: 'storage',
  raid: 'storage',
  ecc: 'system',
  hardwareErrors: 'system',
  firmware: 'system',
}
