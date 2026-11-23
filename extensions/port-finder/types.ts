import type {
  BlockReason,
  ContainerRef,
  OwnerKind,
  StopSignal,
  UnitRef,
} from '../shared/process.ts'

export type { BlockReason, ContainerRef, OwnerKind, UnitRef } from '../shared/process.ts'

export type Proto = 'tcp' | 'udp'

/** One process named by `ss` as holding a socket. */
export interface SocketOwner {
  name: string
  pid: number
  fd: number
}

/** A listening TCP or bound UDP socket, from `ss -Htulnpe`. */
export interface Socket {
  proto: Proto
  /** Local address without brackets or interface: `127.0.0.1`, `::1`, `0.0.0.0`, `*`. */
  address: string
  /** Bound interface (`%lo`, `%wg0`), when any. */
  iface: string | null
  port: number
  /** Empty when `ss` may not name the process (another user's socket). */
  owners: SocketOwner[]
  /** Owner UID (`ss -e` prints it only when not 0; null without `-e`). */
  uid: number | null
  inode: number | null
  /** cgroup path of the process that opened the socket. */
  cgroup: string | null
}

/** One row of `ps -e -o pid=,ppid=,pgid=,sid=,uid=,etimes=,pcpu=,rss=,comm=`. */
export interface PsRow {
  pid: number
  ppid: number
  pgid: number
  sid: number
  uid: number
  /** Seconds since the process started. */
  etimes: number
  pcpu: number
  rssKb: number
  name: string
}

export interface ContainerInfo extends ContainerRef {
  image: string
  status: string
  /** Host ports the container publishes. */
  ports: Array<{ port: number; proto: Proto }>
}

export type Exposure = 'local' | 'network'

export interface ChainLink {
  pid: number
  name: string
}

export interface ProcessView {
  pid: number
  name: string
  user: string | null
  uid: number
  /** Masked command line, or null when it cannot be read. */
  commandLine: string | null
  uptimeSec: number
  cpu: number
  rssKb: number
  /** Root first, ending with the process. */
  chain: ChainLink[]
}

export interface SocketView {
  proto: Proto
  address: string
  port: number
  exposure: Exposure
}

export interface StopView {
  /** The command shown before it runs: `kill -TERM -- -9100`. */
  display: string
  elevated: boolean
  signal: StopSignal | null
  /** The package manager whose group is stopped, when any. */
  via: string | null
}

export interface Row {
  /** Stable while the owner lives: `pid:9120`, `unit:nginx.service`, `container:<id>`, `socket:tcp:80`. */
  key: string
  name: string
  pid: number | null
  /** Extra PIDs sharing the socket (`SO_REUSEPORT`, pre-forked workers). */
  morePids: number[]
  uid: number | null
  user: string | null
  kind: OwnerKind
  exposure: Exposure
  ports: number[]
  sockets: SocketView[]
  unit: UnitRef | null
  container: ContainerInfo | null
  process: ProcessView | null
  stop: StopView | null
  forceStop: StopView | null
  /** Why the owner cannot be stopped (when `stop` is null). */
  blocked: BlockReason | null
}

export type Filter =
  | { type: 'all'; proto: Proto | null }
  | { type: 'port'; from: number; to: number; proto: Proto | null }
  | { type: 'pid'; pid: number; proto: Proto | null }
  | { type: 'text'; text: string; proto: Proto | null }
  | { type: 'free'; from: number }
  | { type: 'invalid'; reason: 'port' }

export interface FreeResult {
  from: number
  port: number | null
  /** Ports from `from` up to the free one that are taken. */
  taken: number[]
}

/** A program the tool needs that is not installed. */
export interface Missing {
  program: string
  /** The package that provides it. */
  pkg: string
}

export interface ListPayload {
  query?: string
}

export interface ListResult {
  filter: Filter
  rows: Row[]
  free: FreeResult | null
  missing: Missing[]
  refreshMs: number
}

export interface DetailsPayload {
  pid: number
  ports?: number[]
}

export interface Details {
  pid: number
  cwd: string | null
  /** Established TCP connections on the row's ports. */
  connections: number
}

export interface StopPayload {
  key: string
  force?: boolean
  elevate?: boolean
}

export type StopOutcome =
  | 'stopped'
  | 'gone'
  | 'still-running'
  | 'still-listening'
  | 'blocked'
  | 'permission'
  | 'cancelled'
  | 'missing'
  | 'failed'

export interface StopResult {
  outcome: StopOutcome
  /** The command that ran. */
  display?: string
  /** still-listening: who holds the port now (the supervisor that restarted it). */
  by?: string
  reason?: BlockReason
  missing?: Missing
  message?: string
}

export interface WhoListensPayload {
  port: number
}

export interface WhoListensResult {
  pid: number | null
  name: string
  kind: OwnerKind
}

export interface EvalPayload {
  text?: string
}

export interface EvalItem {
  id: string
  title: string
  subtitle: string
  icon: string
  execute: { channel: 'open'; payload: { query: string } }
  openTool: string
  toolQuery: string
  confidence: number
}
