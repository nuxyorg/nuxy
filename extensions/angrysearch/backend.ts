import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  AngrysearchItem,
  SearchPayload,
  SearchResult,
  DbStatus,
  DbRow,
  FilePreview,
  PreviewRequest,
} from './types.ts'
import { parseIgnoredRoots } from './utils.ts'
import { buildPreview } from './preview.ts'
import { registerRegexFunction, regexScan } from './regex-scan.ts'

type Db = ReturnType<CoreContext['db']['open']>

let activeDb: Db | null = null
let isUpdating = false
let lastUpdate: Date | null = null
/** Bumped per search request; a regex scan that sees a newer value stops early. */
let searchSeq = 0

const DEFAULT_IGNORED_ROOTS = [
  '/proc',
  '/dev',
  '/sys',
  '/snap',
  '/run',
  '/tmp',
  '/var/run',
  '/var/lock',
]

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'i')
    return true
  } catch {
    return false
  }
}

/**
 * Walks the filesystem from `scanRoot`, skipping any directory in
 * `ignoredRoots` that sits directly under the scan root. This mirrors the
 * legacy safety behavior of never descending into volatile/virtual
 * filesystems (e.g. /proc, /sys) when the scan root is "/".
 */
async function updateDatabase(core: CoreContext): Promise<void> {
  if (isUpdating) return
  isUpdating = true

  try {
    const scanRoot = (await core.settings.read<string>('scanRoot'))?.trim() || '/'
    const ignoredRootsRaw = await core.settings.read<string | string[]>('ignoredRoots')
    // An empty string is how the settings UI persists an untouched field — treat it as unset.
    const ignoredList =
      ignoredRootsRaw === null || (typeof ignoredRootsRaw === 'string' && !ignoredRootsRaw.trim())
        ? DEFAULT_IGNORED_ROOTS
        : parseIgnoredRoots(ignoredRootsRaw)
    const ignoredSet = new Set(ignoredList)

    const tempDb = core.db.open('temp_angry_database')
    tempDb.exec('PRAGMA synchronous = OFF;')
    tempDb.exec('PRAGMA journal_mode = MEMORY;')
    tempDb.exec('DROP TABLE IF EXISTS angry_table;')
    tempDb.exec('CREATE VIRTUAL TABLE angry_table USING fts4(directory, path)')
    const insertStmt = tempDb.prepare('INSERT INTO angry_table VALUES (?, ?)')

    let batch: [string, string][] = []
    const flush = (): void => {
      if (batch.length === 0) return
      tempDb.exec('BEGIN TRANSACTION')
      for (const [isDir, p] of batch) {
        insertStmt.run(isDir, p)
      }
      tempDb.exec('COMMIT')
      batch = []
    }

    // Fail loudly if the root itself is unreadable, rather than replacing a good index with an empty one.
    try {
      await core.fs.readDir(scanRoot)
    } catch (rootError) {
      tempDb.close()
      core.logger.error(
        `Scan root "${scanRoot}" is not readable; keeping existing index:`,
        rootError
      )
      return
    }

    const queue: string[] = [scanRoot]

    while (queue.length > 0) {
      const currentDir = queue.shift()!

      try {
        const entries = await core.fs.readDir(currentDir)
        for (const entry of entries) {
          const fullPath = currentDir === '/' ? `/${entry.name}` : `${currentDir}/${entry.name}`

          if (entry.isDir) {
            if (currentDir === scanRoot && ignoredSet.has(fullPath)) {
              continue
            }
            queue.push(fullPath)
            batch.push(['1', fullPath])
          } else {
            batch.push(['0', fullPath])
          }

          if (batch.length >= 5000) {
            flush()
            await new Promise((r) => setTimeout(r, 0))
          }
        }
      } catch {
        // Ignore permission denied and other errors during traversal
      }
    }

    flush()
    tempDb.close()

    if (activeDb) {
      activeDb.close()
      activeDb = null
    }

    const tempDbPath = core.db.path('temp_angry_database')
    const mainDbPath = core.db.path('angry_database')

    try {
      if (await core.fs.fileExists(tempDbPath)) {
        await core.fs.rename(tempDbPath, mainDbPath)
      }
    } catch (renameError) {
      core.logger.error('Failed to rename temp database:', renameError)
    }

    activeDb = core.db.open('angry_database')
    registerRegexFunction(activeDb)
    lastUpdate = new Date()
  } catch (error) {
    core.logger.error('Database update failed:', error)
  } finally {
    isUpdating = false
  }
}

/** `updateIntervalHours` setting (default 6) in milliseconds. */
async function updateIntervalMs(core: CoreContext): Promise<number> {
  const hours = (await core.settings.read<number>('updateIntervalHours')) ?? 6
  return hours * 60 * 60 * 1000
}

export function register(core: CoreContext): void {
  core.registry.registerTool({
    name: 'angrysearch',
  })

  function getDb(): Db | null {
    if (activeDb) return activeDb
    try {
      activeDb = core.db.open('angry_database')
      registerRegexFunction(activeDb)
    } catch {
      // db not yet created
    }
    return activeDb
  }

  // Index on startup only when there is no index yet or it is older than
  // updateIntervalHours. The index file's mtime is the persisted "last update",
  // so restarting Nuxy (or the worker) no longer re-scans the whole disk.
  void (async () => {
    try {
      const mainDbPath = core.db.path('angry_database')
      if (await core.fs.fileExists(mainDbPath)) {
        const { mtimeMs } = await core.fs.stat(mainDbPath)
        lastUpdate = new Date(mtimeMs)
        getDb()
        if (Date.now() - mtimeMs < (await updateIntervalMs(core))) return
      }
    } catch (error) {
      core.logger.warn('Could not read the existing index; re-indexing:', error)
    }
    await updateDatabase(core)
  })()

  // Periodic check tick for automatic re-indexing
  setInterval(
    () => {
      void (async () => {
        try {
          const intervalMs = await updateIntervalMs(core)
          if (lastUpdate && Date.now() - lastUpdate.getTime() >= intervalMs) {
            void updateDatabase(core)
          }
        } catch {
          // ignore
        }
      })()
    },
    5 * 60 * 1000
  )

  core.ipc.handle('updateDatabase', async (): Promise<boolean> => {
    if (!isUpdating) void updateDatabase(core)
    return true
  })

  core.ipc.handle('getStatus', async (): Promise<DbStatus> => {
    return {
      isUpdating,
      lastUpdate: lastUpdate ? lastUpdate.toISOString() : null,
      exists: !!activeDb,
    }
  })

  core.ipc.handle('openFile', async (payload: unknown): Promise<boolean> => {
    await core.shell.open(payload as string)
    return true
  })

  core.ipc.handle('openLocation', async (payload: unknown): Promise<boolean> => {
    const filePath = payload as string
    const dir = filePath.replace(/\/[^/]*$/, '') || '/'
    await core.shell.open(dir)
    return true
  })

  core.ipc.handle('preview', async (payload: unknown): Promise<FilePreview> => {
    // A bare path string is accepted too.
    const req = (typeof payload === 'string' ? { path: payload } : payload) as
      | Partial<PreviewRequest>
      | null
      | undefined
    const path = req?.path
    if (typeof path !== 'string' || !path.startsWith('/')) {
      throw new Error('preview: expected an absolute path')
    }
    return buildPreview(core.fs, path, { shell: core.shell, force: req?.force === true })
  })

  core.ipc.handle('search', async (payload: unknown): Promise<SearchResult> => {
    const seq = ++searchSeq
    const p = payload as SearchPayload | null | undefined
    const text = p?.query ?? ''
    const isRegex = p?.regex === true
    const query = text.trim()

    if (query.length < 3) {
      return { items: [] }
    }

    // An invalid pattern would make REGEXP throw on every row of a full-table scan
    // (seconds on a large index), blocking this worker and every search queued behind it.
    if (isRegex && !isValidRegex(query)) {
      return { items: [] }
    }

    try {
      const database = getDb()

      if (!database) {
        return { items: [] }
      }

      const searchLimit = (await core.settings.read<number>('searchLimit')) ?? 500
      const limitVal = Number(searchLimit)

      let results: DbRow[]

      if (isRegex) {
        const rows = await regexScan(database, query, limitVal, () => seq !== searchSeq)
        // Superseded by a newer search; the controller drops this reply anyway.
        if (!rows) return { items: [] }
        results = rows
      } else {
        const stmt = database.prepare(
          `SELECT path, directory FROM angry_table WHERE path LIKE ? LIMIT ${limitVal}`
        )
        results = stmt.all(`%${query}%`) as unknown as DbRow[]
      }

      const items: AngrysearchItem[] = results.map((row) => {
        const filePath = row.path
        const name = filePath.split('/').pop() || filePath
        const isDir = String(row.directory) === '1'

        return {
          id: `angry-${filePath}`,
          title: name,
          subtitle: filePath,
          value: filePath,
          isDir,
        }
      })

      return { items }
    } catch {
      // silently fail if DB not found or invalid regex syntax
      return { items: [] }
    }
  })
}
