import type { Grade } from '../shared/measure.ts'
import type { DiagSummary } from '../shared/diag-summary.ts'
import type { CheckStatus, DetailValue, Results as ResultsOf } from '../shared/check-runner.ts'

export type { CheckStatus, DetailValue }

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

/**
 * Why a check was skipped, or a note on its status:
 * - `missing`: a program is not installed (`details.missing` names it)
 * - `needsPrivileges`: SMART needs root / pkexec
 * - `noHardware`: no battery / fans / md / EDAC on this machine
 * - `cancelled`: the run was stopped
 */
export type CheckReason = 'missing' | 'needsPrivileges' | 'noHardware' | 'cancelled'

/** One disk as smartctl reports it; null fields are not reported by the drive. */
export interface DriveReport {
  device: string
  /** `NVMe`, `ATA`, `SCSI`… */
  protocol: string | null
  model: string | null
  serial: string | null
  firmware: string | null
  capacityBytes: number | null
  /** False for a spinning disk; null when unknown. */
  ssd: boolean | null
  passed: boolean | null
  /** Share of rated life used (NVMe percentage used, SSD wear attributes). */
  wearPct: number | null
  spare: number | null
  spareThreshold: number | null
  criticalWarning: number | null
  mediaErrors: number | null
  unsafeShutdowns: number | null
  reallocated: number | null
  pending: number | null
  uncorrectable: number | null
  temperatureC: number | null
  powerOnHours: number | null
  powerCycles: number | null
  writtenBytes: number | null
  /** Good / Caution / Bad; null when the drive could not be read (needs root). */
  status: 'pass' | 'warn' | 'fail' | null
}

/** One sensor's value, listed in the check's detail panel. */
export interface Reading {
  label: string
  value: number
  unit: 'celsius' | 'rpm'
  /** Critical limit (temperatures), when the chip reports one. */
  crit?: number | null
  /** High threshold (temperatures): above normal operation, below crit. */
  max?: number | null
}

export interface CheckResult {
  id: CheckId
  status: CheckStatus
  details: Record<string, DetailValue>
  /** Every sensor behind the check (thermals, fans). */
  readings?: Reading[]
  /** Every disk (drives check). */
  drives?: DriveReport[]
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

/** Read access to a run's results by check id. */
export type Results = ResultsOf<CheckResult>

/** Reply of `related`: the hub tools that are installed, with their latest result. */
export interface RelatedResult {
  tools: DiagSummary[]
}
