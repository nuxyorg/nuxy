import type { Grade } from '../shared/measure.ts'
import type { CheckStatus, DetailValue, Results as ResultsOf } from '../shared/check-runner.ts'

export type { CheckStatus, DetailValue }

/** The checks, in display order. */
export const CHECK_IDS = [
  'interface',
  'link',
  'clock',
  'vpn',
  'gateway',
  'dnsSystem',
  'dnsPublic',
  'internet',
  'https',
  'captive',
  'ipv6',
  'mtu',
] as const

export type CheckId = (typeof CHECK_IDS)[number]

/** Stages run one after the other; the checks of one stage run in parallel. */
export type Stage = 'local' | 'router' | 'dns' | 'internet' | 'path'

/**
 * Why a check was skipped, or a note on its status:
 * - `missing`: a program is not installed (`details.missing` names it)
 * - `offline`: no interface / address, so nothing beyond the machine can be checked
 * - `noGateway`: the default route has no gateway (point-to-point VPN)
 * - `vpn`: the link check does not apply to a VPN interface
 * - `noIpv6`: no global IPv6 address (informational)
 * - `internetDown`: the MTU search needs the internet check to pass
 * - `unreachable`: the probe could not reach its server at all
 * - `ignoresPing`: the router does not answer ping but everything after it works
 * - `cancelled`: the run was stopped
 */
export type CheckReason =
  | 'missing'
  | 'offline'
  | 'noGateway'
  | 'vpn'
  | 'noIpv6'
  | 'internetDown'
  | 'unreachable'
  | 'ignoresPing'
  | 'cancelled'

/**
 * One check's outcome. `details` holds raw values (numbers, addresses, names); the
 * frontend turns them into localized text, so the backend never builds UI strings.
 */
export interface CheckResult {
  id: CheckId
  status: CheckStatus
  details: Record<string, DetailValue>
  reason?: CheckReason
  /** Unexpected failure of the check itself (a bug or an odd system), never shown raw alone. */
  error?: string
}

export type InterfaceKind = 'ethernet' | 'wifi' | 'vpn'

export type RuleId =
  | 'offline'
  | 'captive'
  | 'clock'
  | 'weakWifi'
  | 'gatewayLoss'
  | 'crowdedWifi'
  | 'beyondRouter'
  | 'dnsDown'
  | 'dnsSlow'
  | 'tlsFails'
  | 'ipv6Broken'
  | 'mtuLow'
  | 'someFailed'
  | 'healthy'

/** What the verdict suggests doing; run by the frontend on the user's key press only. */
export type NextStep =
  | { kind: 'openTool'; toolId: string; query: string }
  | { kind: 'openPortal'; url: string }
  | { kind: 'copyCommand'; command: string }

export interface Verdict {
  rule: RuleId
  params: Record<string, string | number>
  nextStep?: NextStep
}

export interface HealthScore {
  /** 0…100 */
  overall: number
  grade: Grade | 'offline'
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
  /** Epoch ms when the run finished. */
  at: number
  score: HealthScore
  rule: RuleId
  params: Record<string, string | number>
}

export interface StatusResult {
  run: RunSnapshot | null
  history: HistoryEntry[]
  /** The `maskAddresses` setting: whether Ctrl+C masks addresses. */
  maskAddresses: boolean
}

export interface DoctorSettings {
  pingTarget: string
  dnsDomains: string[]
  keepHistory: boolean
  maskAddresses: boolean
}

/** Read access to a run's results by check id. */
export type Results = ResultsOf<CheckResult>
