/** A program the tool needs but could not run, for the "required: X" message. */
export interface Missing {
  program: string
  pkg: string
}

// ── Partitions ───────────────────────────────────────────────────────────────

/** One real filesystem from `df`. */
export interface Partition {
  source: string
  fstype: string
  size: number
  used: number
  avail: number
  target: string
  /** Other mount points of the same device (btrfs subvolumes, bind mounts). */
  sharedWith: string[]
}

export interface PartitionsReply {
  partitions: Partition[]
  home: string
  missing?: Missing
}

/** One line of `/proc/mounts`. */
export interface MountEntry {
  source: string
  target: string
  fstype: string
}

// ── Scans ────────────────────────────────────────────────────────────────────

export type JobKind = 'folder' | 'largest'
export type JobState = 'running' | 'done' | 'cancelled' | 'failed' | 'missing'
export type Scanner = 'du' | 'gdu' | 'dust' | 'find'

/** Why a path cannot be moved to the trash (see `utils/guard.ts`). */
export type GuardReason =
  | 'invalid'
  | 'root'
  | 'system'
  | 'home'
  | 'outside-home'
  | 'mount'
  | 'contains-mount'
  | 'home-protected'
  | 'trash-dir'
  | 'symlink'

/** One child of a scanned folder, or one file of "largest files". */
export interface Entry {
  name: string
  path: string
  /**
   * Disk usage in bytes (allocated blocks, like `df`).
   * `null` while the listing is shown before the scanner has sized this entry.
   */
  bytes: number | null
  /** Newest modification time in the subtree (folders) or of the file, epoch ms. */
  mtimeMs: number | null
  isDir: boolean
  /** Set when the guard refuses to trash this entry. */
  blocked?: GuardReason
}

/** What `scan` / `largest` / `scanStatus` return. */
export interface ScanStatus {
  /** Job id, or null for a cached result with no rescan running. */
  id: string | null
  kind: JobKind
  path: string
  state: JobState
  scanner: Scanner
  /** Biggest first. Hidden entries are left out when `showHidden` is off. */
  entries: Entry[]
  /** Size of the folder itself (null until the scanner reports it). */
  total: number | null
  /** The last entry the scanner finished: what the breadcrumb shows while reading. */
  current: string | null
  startedAt: number
  finishedAt: number | null
  elapsedMs: number
  /** Some folders could not be read (du exit 1): the numbers are a lower bound. */
  partial?: boolean
  /** Epoch ms of the cached result this status shows (when it came from the cache). */
  cachedAt?: number
  error?: string
  missing?: Missing
  /** df vs du explanation, when this folder is a mount point and the numbers disagree. */
  gap?: GapExplanation | null
}

export interface ScanPayload {
  path?: string
  /** Rescan even when a fresh cached result exists (Ctrl+R). */
  force?: boolean
}

export interface ScanReply {
  /** The status to show right away: the cache, or the new job's first status. */
  status: ScanStatus
  /** The job to poll, or null when the cached result is fresh enough. */
  jobId: string | null
}

// ── df vs du ─────────────────────────────────────────────────────────────────

export interface DeletedOpen {
  pid: number
  command: string
  bytes: number
  path: string
}

export type GapReason =
  | { kind: 'snapshots'; tool: 'snapper' | null; count: number | null }
  | { kind: 'deleted-open'; bytes: number; files: DeletedOpen[] }
  | { kind: 'reserved'; bytes: number }
  | { kind: 'shared'; mounts: string[] }
  | { kind: 'unreadable' }

export interface GapExplanation {
  /** `df` used. */
  usedBytes: number
  /** What the scan added up to. */
  scannedBytes: number
  gapBytes: number
  reasons: GapReason[]
}

// ── Reclaimable ──────────────────────────────────────────────────────────────

export type CandidateId =
  | 'trash'
  | 'user-caches'
  | 'node-modules'
  | 'rust-target'
  | 'pnpm-store'
  | 'npm-cache'
  | 'yarn-cache'
  | 'bun-cache'
  | 'cargo-registry'
  | 'go-modcache'
  | 'pip-cache'
  | 'gradle-cache'
  | 'old-downloads'
  | 'journal'
  | 'coredumps'
  | 'flatpak'
  | 'docker'
  | 'package-cache'
  | 'snapshots'

/** A clean-up, as data. The backend runs only plans it built itself, after the guard. */
export type Plan =
  | {
      kind: 'command'
      cmd: string
      args: string[]
      /** Runs through `pkexec` (asks for a password). */
      elevated: boolean
      /** Time limit in seconds. */
      limitSecs: number
      /** The command, verbatim, as shown before it runs. */
      display: string
    }
  | { kind: 'trash'; paths: string[]; display: string }
  /** Shown with instructions, never run (snapshots). */
  | { kind: 'info'; display: string }

export interface CandidateItem {
  /** Stable id (usually the path). */
  id: string
  label: string
  path?: string
  bytes: number
  mtimeMs?: number
}

export interface CandidateView {
  id: CandidateId
  /** Bytes the clean-up gets back (an estimate for tool commands). */
  bytes: number
  items: CandidateItem[]
  /** Values for the description (`{count}`, `{keep}`, …). */
  detail?: Record<string, string | number>
  plan: Plan | null
  /** A stronger second clean-up on Shift+Del (`docker system prune -a`). */
  altPlan?: Plan | null
  /** Items can be cleaned one by one (Enter shows them, Del on an item trashes it). */
  perItem: boolean
  missing?: Missing
  error?: string
}

export interface CandidatesPayload {
  /** Probe again even when the last run is recent (Ctrl+R). */
  refresh?: boolean
}

export interface CandidatesReply {
  candidates: CandidateView[]
  /** Sum of every candidate that has a runnable plan. */
  totalBytes: number
  /** Epoch ms of the probe run (older when it came from the cache). */
  at: number
  running: boolean
}

export interface CleanupPayload {
  id?: string
  /** Item ids for per-item candidates; all items when omitted. */
  items?: string[]
  /** Run the alternative (stronger) plan. */
  alt?: boolean
}

export type ActionOutcome =
  | 'done'
  | 'blocked'
  | 'missing'
  | 'cancelled'
  | 'permission'
  | 'failed'
  | 'gone'

export interface ActionResult {
  outcome: ActionOutcome
  /** The command that ran (or would have). */
  display?: string
  reason?: GuardReason
  missing?: Missing
  message?: string
}

// ── Provider ─────────────────────────────────────────────────────────────────

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface EvalItem {
  id: string
  title: string
  subtitle?: string
  icon?: string
  execute?: { channel: string; payload: unknown }
}
