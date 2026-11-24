import type { SpawnHandle } from '@nuxyorg/core'
import type { Entry, JobKind, JobState, Missing, Scanner } from '../types.ts'
import { DuFolder, NulRecords, parseDuRecord } from './parse-du.ts'
import { parseFindFile, topBySize, type FoundFile } from './parse-find.ts'
import { parseDust, parseGdu, type TreeResult } from './parse-gdu.ts'

/** Seconds `timeout` waits after TERM before it sends KILL. */
const KILL_AFTER = '5'
/** gdu exports the whole tree: past this, give up and use `du`. */
const MAX_TREE_BYTES = 64 * 1024 * 1024
/** Largest files kept while streaming, and shown. */
const KEEP_FILES = 500
export const LARGEST_COUNT = 100

const PACKAGES: Record<Scanner, string> = {
  du: 'coreutils',
  find: 'findutils',
  gdu: 'gdu',
  dust: 'dust',
}

export interface Command {
  scanner: Scanner
  cmd: string
  args: string[]
}

function timed(scanner: Scanner, secs: number, args: string[]): Command {
  return { scanner, cmd: 'timeout', args: ['-k', KILL_AFTER, String(secs), scanner, ...args] }
}

function duCommand(path: string, cross: boolean, secs: number): Command {
  return timed('du', secs, [
    '-0',
    '-a',
    ...(cross ? [] : ['-x']),
    '-B1',
    '--max-depth=1',
    '--time',
    '--time-style=+%s',
    '--',
    path,
  ])
}

/** The scan of one folder: the faster scanner first when installed, `du` as the fallback. */
export function folderCommands(
  scanner: 'du' | 'gdu' | 'dust',
  path: string,
  opts: { cross: boolean; limitSecs: number }
): Command[] {
  const du = duCommand(path, opts.cross, opts.limitSecs)
  const x = opts.cross ? [] : ['-x']
  if (scanner === 'gdu') return [timed('gdu', opts.limitSecs, ['-n', ...x, '-o-', path]), du]
  if (scanner === 'dust') {
    const args = ['-j', '-o', 'b', '-d', '1', '-p', '-P', '-n', '100000', ...x, path]
    return [timed('dust', opts.limitSecs, args), du]
  }
  return [du]
}

/** Files over 50 MB under `path`, on its filesystem. */
export function largestCommand(path: string, limitSecs: number): Command {
  return timed('find', limitSecs, [
    path,
    '-xdev',
    '-type',
    'f',
    '-size',
    '+50M',
    '-printf',
    '%s\\t%T@\\t%p\\0',
  ])
}

export interface JobSpec {
  id: string
  kind: JobKind
  path: string
  commands: Command[]
  /** Which children are folders (one `readDir` before the scan). */
  isDir: ReadonlyMap<string, boolean>
}

export interface JobDeps {
  spawn: (cmd: string, args: string[]) => SpawnHandle
  now: () => number
}

export interface JobSnapshot {
  id: string
  kind: JobKind
  path: string
  state: JobState
  scanner: Scanner
  entries: Entry[]
  total: number | null
  current: string | null
  startedAt: number
  finishedAt: number | null
  elapsedMs: number
  partial?: boolean
  error?: string
  missing?: Missing
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** One streaming scan: a child process, its parser and its cancel. Runs in the worker. */
export class ScanJob {
  readonly done: Promise<void>
  private resolve!: () => void
  private state: JobState = 'running'
  private scanner: Scanner
  private handle: SpawnHandle | null = null
  private startedAt = 0
  private finishedAt: number | null = null
  private partial = false
  private error: string | undefined
  private missing: Missing | undefined
  // Parsers (one is used, by scanner).
  private records = new NulRecords()
  private folder: DuFolder
  private files: FoundFile[] = []
  private tree: TreeResult | null = null
  private text = ''
  private current: string | null = null

  constructor(
    readonly spec: JobSpec,
    private readonly deps: JobDeps
  ) {
    this.scanner = spec.commands[0]?.scanner ?? 'du'
    this.folder = new DuFolder(spec.path)
    this.done = new Promise((r) => (this.resolve = r))
  }

  get running(): boolean {
    return this.state === 'running'
  }

  start(): void {
    this.startedAt = this.deps.now()
    this.run(0)
  }

  cancel(): void {
    if (this.state !== 'running') return
    this.settle('cancelled')
    this.handle?.kill('SIGTERM')
  }

  private run(index: number): void {
    const command = this.spec.commands[index]
    this.scanner = command.scanner
    this.records = new NulRecords()
    this.folder = new DuFolder(this.spec.path)
    this.text = ''
    let handle: SpawnHandle
    try {
      handle = this.deps.spawn(command.cmd, command.args)
    } catch (err) {
      this.error = String(err)
      this.settle('failed')
      return
    }
    this.handle = handle
    handle.onData((chunk) => {
      if (this.handle === handle && this.state === 'running') this.feed(chunk)
    })
    handle.onClose((code) => {
      if (this.handle === handle && this.state === 'running') this.closed(code, index)
    })
  }

  private feed(chunk: string): void {
    if (this.scanner === 'gdu' || this.scanner === 'dust') {
      this.text += chunk
      if (this.text.length > MAX_TREE_BYTES) {
        // Too big to parse in memory: drop it and let `du` stream instead.
        this.text = ''
        this.handle?.kill('SIGTERM')
      }
      return
    }
    for (const rec of this.records.push(chunk)) this.record(rec)
  }

  private record(rec: string): void {
    if (this.scanner === 'find') {
      const f = parseFindFile(rec)
      if (!f) return
      this.files.push(f)
      this.current = f.path
      if (this.files.length > KEEP_FILES * 2) this.files = topBySize(this.files, KEEP_FILES)
      return
    }
    this.folder.add(parseDuRecord(rec, true))
    this.current = this.folder.current
  }

  private closed(code: number | null, index: number): void {
    for (const rec of this.records.end()) this.record(rec)
    const tree = this.scanner === 'gdu' || this.scanner === 'dust'
    if (tree) {
      const parsed =
        code === 0
          ? this.scanner === 'gdu'
            ? parseGdu(this.text, this.spec.path)
            : parseDust(this.text, this.spec.path)
          : null
      this.text = ''
      if (parsed) {
        this.tree = parsed
        this.settle('done')
        return
      }
      if (index + 1 < this.spec.commands.length) {
        this.run(index + 1)
        return
      }
      this.error = code === 124 ? 'timeout' : `exit ${code}`
      this.settle('failed')
      return
    }
    if (code === 0 || code === 1) {
      // du and find exit 1 when some folders could not be read: the rest is right.
      this.partial = code === 1
      this.settle('done')
    } else if (code === 127) {
      this.missing = { program: this.scanner, pkg: PACKAGES[this.scanner] }
      this.settle('missing')
    } else {
      this.error = code === 124 ? 'timeout' : code === null ? 'killed' : `exit ${code}`
      this.settle('failed')
    }
  }

  private settle(state: JobState): void {
    this.state = state
    this.finishedAt = this.deps.now()
    this.resolve()
  }

  private entries(): { entries: Entry[]; total: number | null } {
    const dirs = this.spec.isDir
    if (this.spec.kind === 'largest') {
      return {
        entries: topBySize(this.files, LARGEST_COUNT).map((f) => ({
          name: baseName(f.path),
          path: f.path,
          bytes: f.bytes,
          mtimeMs: f.mtimeMs,
          isDir: false,
        })),
        total: null,
      }
    }
    if (this.tree) {
      const entries = this.tree.children.map((c) => ({
        name: c.name,
        path: c.path,
        bytes: c.bytes,
        mtimeMs: c.mtimeMs,
        isDir: dirs.get(c.name) ?? c.isDir,
      }))
      return { entries: topBySize(entries, entries.length), total: this.tree.total }
    }
    const prefix = this.spec.path === '/' ? '/' : `${this.spec.path}/`
    const entries = [...this.folder.children].map(([name, c]) => ({
      name,
      path: prefix + name,
      bytes: c.bytes,
      mtimeMs: c.mtimeMs,
      isDir: dirs.get(name) ?? false,
    }))
    return { entries: topBySize(entries, entries.length), total: this.folder.total }
  }

  snapshot(): JobSnapshot {
    const { entries, total } = this.entries()
    const end = this.finishedAt ?? this.deps.now()
    return {
      id: this.spec.id,
      kind: this.spec.kind,
      path: this.spec.path,
      state: this.state,
      scanner: this.scanner,
      entries,
      total,
      current: this.current,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      elapsedMs: Math.max(0, end - this.startedAt),
      ...(this.partial ? { partial: true } : {}),
      ...(this.error ? { error: this.error } : {}),
      ...(this.missing ? { missing: this.missing } : {}),
    }
  }
}
