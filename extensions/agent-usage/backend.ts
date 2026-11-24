import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { AgentId, AgentUsage, UsagePayload, UsageResult } from './types.ts'
import { bucketClaudeTokens, CLAUDE_USAGE_URL, parseClaudeLimits } from './utils/claude.ts'
import { codexWindows, parseCodexSession, type CodexSession } from './utils/codex.ts'
import {
  CURSOR_EVENTS_MAX_PAGES,
  CURSOR_EVENTS_URL,
  CURSOR_USAGE_URL,
  decryptCursorToken,
  parseCursorEvents,
  parseCursorLimits,
} from './utils/cursor.ts'
import { opencodeHistorySql, parseOpencodeHistory } from './utils/opencode.ts'
import { dayDirParts, emptyTotals, localDayStart } from './utils/format.ts'
import { addTotals, buildEmptyHistory, historySince, todayFromHistory } from './utils/history.ts'

const CACHE_MS = 60_000
const FETCH_TIMEOUT_MS = 10_000
/** Transcripts larger than this are skipped instead of read into memory. */
const MAX_LOG_BYTES = 64 * 1024 * 1024
/** Codex session files read at most while looking for the latest rate limits. */
const MAX_CODEX_FILES = 20

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'agent-usage' })

  const home = core.fs.homedir()
  let cache: UsageResult | null = null
  let pending: Promise<UsageResult> | null = null

  async function exists(path: string): Promise<boolean> {
    try {
      return await core.fs.fileExists(path)
    } catch {
      return false
    }
  }

  async function listDir(path: string) {
    try {
      return await core.fs.readDir(path)
    } catch {
      return []
    }
  }

  /** Text of a file modified at or after `since`, or null. */
  async function readIfTouched(path: string, since: number): Promise<string | null> {
    try {
      const st = await core.fs.stat(path)
      if (st.isDir || st.mtimeMs < since || st.size > MAX_LOG_BYTES) return null
      return await core.fs.readFile(path, 'utf8')
    } catch {
      return null
    }
  }

  function baseUsage(id: AgentId, now: number): AgentUsage {
    return {
      id,
      plan: null,
      windows: [],
      today: null,
      history: buildEmptyHistory(now),
      models: null,
      limitsAt: null,
      error: null,
    }
  }

  // ── Claude Code ────────────────────────────────────────────────────────────

  async function claudeTranscripts(since: number): Promise<string[]> {
    const root = `${home}/.claude/projects`
    const texts: string[] = []
    for (const project of await listDir(root)) {
      if (!project.isDir) continue
      const dir = `${root}/${project.name}`
      for (const entry of await listDir(dir)) {
        if (!entry.isDir && entry.name.endsWith('.jsonl')) {
          const text = await readIfTouched(`${dir}/${entry.name}`, since)
          if (text) texts.push(text)
        } else if (entry.isDir) {
          const subDir = `${dir}/${entry.name}/subagents`
          for (const sub of await listDir(subDir)) {
            if (sub.isDir || !sub.name.endsWith('.jsonl')) continue
            const text = await readIfTouched(`${subDir}/${sub.name}`, since)
            if (text) texts.push(text)
          }
        }
      }
    }
    return texts
  }

  async function claude(now: number, _todayStart: number): Promise<AgentUsage | null> {
    if (!(await exists(`${home}/.claude`))) return null
    const since = historySince(now)
    const usage = baseUsage('claude', now)
    usage.today = bucketClaudeTokens(await claudeTranscripts(since), usage.history, since, now)

    let token: string | null = null
    let expiresAt: number | null = null
    try {
      const creds = JSON.parse(
        await core.fs.readFile(`${home}/.claude/.credentials.json`, 'utf8')
      ) as {
        claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown; subscriptionType?: unknown }
      }
      const oauth = creds.claudeAiOauth ?? {}
      token = typeof oauth.accessToken === 'string' && oauth.accessToken ? oauth.accessToken : null
      expiresAt = typeof oauth.expiresAt === 'number' ? oauth.expiresAt : null
      usage.plan = typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : null
    } catch {
      token = null
    }

    if (!token) return { ...usage, error: 'notLoggedIn' }
    if (expiresAt !== null && expiresAt <= now) return { ...usage, error: 'tokenExpired' }

    try {
      const res = await fetch(CLAUDE_USAGE_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
          'anthropic-beta': 'oauth-2025-04-20',
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (res.status === 401) return { ...usage, error: 'tokenExpired' }
      if (!res.ok) {
        core.logger.warn(`agent-usage: Claude usage endpoint answered HTTP ${res.status}`)
        return { ...usage, error: 'requestFailed' }
      }
      return { ...usage, windows: parseClaudeLimits(await res.json()), limitsAt: now }
    } catch (err) {
      core.logger.warn('agent-usage: Claude usage request failed', {
        message: err instanceof Error ? err.message : String(err),
      })
      return { ...usage, error: 'requestFailed' }
    }
  }

  // ── Codex ──────────────────────────────────────────────────────────────────

  async function codexReadSession(path: string): Promise<CodexSession | null> {
    try {
      const st = await core.fs.stat(path)
      if (st.size > MAX_LOG_BYTES) return null
      return parseCodexSession(await core.fs.readFile(path, 'utf8'))
    } catch {
      return null
    }
  }

  const desc = (names: string[]) => [...names].sort().reverse()

  /** Session files, newest first (folders are yyyy/mm/dd, files start with their start time). */
  async function* codexFilesNewestFirst(root: string): AsyncGenerator<string> {
    for (const y of desc((await listDir(root)).filter((e) => e.isDir).map((e) => e.name))) {
      for (const m of desc(
        (await listDir(`${root}/${y}`)).filter((e) => e.isDir).map((e) => e.name)
      )) {
        const monthDir = `${root}/${y}/${m}`
        for (const d of desc((await listDir(monthDir)).filter((e) => e.isDir).map((e) => e.name))) {
          const dayDir = `${monthDir}/${d}`
          const files = (await listDir(dayDir)).filter((e) => !e.isDir && e.name.endsWith('.jsonl'))
          for (const f of desc(files.map((e) => e.name))) yield `${dayDir}/${f}`
        }
      }
    }
  }

  async function codex(now: number): Promise<AgentUsage | null> {
    const root = `${home}/.codex/sessions`
    if (!(await exists(`${home}/.codex`))) return null
    const usage = baseUsage('codex', now)
    const parsed = new Map<string, CodexSession | null>()

    for (const bucket of usage.history) {
      const [y, m, d] = dayDirParts(bucket.at)
      const dayDir = `${root}/${y}/${m}/${d}`
      for (const f of await listDir(dayDir)) {
        if (f.isDir || !f.name.endsWith('.jsonl')) continue
        const path = `${dayDir}/${f.name}`
        const session = await codexReadSession(path)
        parsed.set(path, session)
        if (!session?.totals) continue
        addTotals(bucket.totals, session.totals)
        bucket.requests = (bucket.requests ?? 0) + 1
      }
    }
    usage.today = todayFromHistory(usage.history, now)

    let latest: CodexSession | null = null
    let checked = 0
    for await (const path of codexFilesNewestFirst(root)) {
      if (checked++ >= MAX_CODEX_FILES) break
      const session = parsed.has(path) ? parsed.get(path)! : await codexReadSession(path)
      if (session?.rateLimits) {
        latest = session
        break
      }
    }

    const limits = latest?.rateLimits ?? null
    usage.plan = typeof limits?.plan_type === 'string' ? limits.plan_type : null
    usage.windows = codexWindows(limits, now)
    usage.limitsAt = latest?.limitsAt ?? null
    return usage
  }

  // ── Cursor ─────────────────────────────────────────────────────────────────

  const cursorStateDb = () => `${home}/.config/Cursor/User/globalStorage/state.vscdb`

  async function cursorReadAuth(): Promise<{ token: string | null; plan: string | null }> {
    const db = cursorStateDb()
    const sql =
      "SELECT key, value FROM ItemTable WHERE key IN ('cursorAuth/accessToken','cursorAuth/stripeMembershipType');"
    try {
      const res = await core.shell.exec('sqlite3', ['-readonly', '-json', db, sql])
      if (res.code !== 0) return { token: null, plan: null }
      const rows = JSON.parse(res.stdout || '[]') as { key?: string; value?: string }[]
      let token: string | null = null
      let plan: string | null = null
      for (const row of rows) {
        if (row.key === 'cursorAuth/accessToken' && typeof row.value === 'string') token = row.value
        if (row.key === 'cursorAuth/stripeMembershipType' && typeof row.value === 'string')
          plan = row.value
      }
      return { token, plan }
    } catch {
      return { token: null, plan: null }
    }
  }

  async function cursorUnlockToken(sealed: string): Promise<string | null> {
    if (!sealed.startsWith('cursor-safe-storage:v1:')) return sealed
    try {
      const res = await core.shell.exec('secret-tool', ['lookup', 'application', 'cursor'])
      if (res.code !== 0 || !res.stdout) return null
      // secret-tool prints the password with no trailing newline when looked up this way,
      // but trim anyway so a trailing \n from other backends cannot break PBKDF2.
      const password = new TextEncoder().encode(res.stdout.replace(/\n$/, ''))
      return await decryptCursorToken(sealed, password)
    } catch {
      return null
    }
  }

  async function cursorPost(url: string, token: string, body: unknown): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  }

  async function cursorFetchEvents(token: string, since: number, now: number): Promise<unknown[]> {
    const events: unknown[] = []
    let page = 1
    let total = Infinity
    while (page <= CURSOR_EVENTS_MAX_PAGES && events.length < total) {
      const res = await cursorPost(CURSOR_EVENTS_URL, token, {
        startDate: String(since),
        endDate: String(now),
        pageSize: 100,
        page,
      })
      if (res.status === 401) throw Object.assign(new Error('tokenExpired'), { status: 401 })
      if (!res.ok) {
        core.logger.warn(`agent-usage: Cursor events endpoint answered HTTP ${res.status}`)
        break
      }
      const json = (await res.json()) as {
        usageEventsDisplay?: unknown
        totalUsageEventsCount?: unknown
      }
      const batch = Array.isArray(json.usageEventsDisplay) ? json.usageEventsDisplay : []
      events.push(...batch)
      total =
        typeof json.totalUsageEventsCount === 'number' ? json.totalUsageEventsCount : events.length
      if (batch.length === 0) break
      page++
    }
    return events
  }

  async function cursor(now: number, _todayStart: number): Promise<AgentUsage | null> {
    if (!(await exists(cursorStateDb()))) return null
    const usage = baseUsage('cursor', now)

    const auth = await cursorReadAuth()
    usage.plan = auth.plan
    if (!auth.token) return { ...usage, error: 'notLoggedIn' }

    const token = await cursorUnlockToken(auth.token)
    if (!token) return { ...usage, error: 'unreadable' }

    const since = historySince(now)
    try {
      const limitsRes = await cursorPost(CURSOR_USAGE_URL, token, {})
      if (limitsRes.status === 401) return { ...usage, error: 'tokenExpired' }
      if (!limitsRes.ok) {
        core.logger.warn(`agent-usage: Cursor usage endpoint answered HTTP ${limitsRes.status}`)
        return { ...usage, error: 'requestFailed' }
      }
      usage.windows = parseCursorLimits(await limitsRes.json())
      usage.limitsAt = now

      try {
        const events = await cursorFetchEvents(token, since, now)
        usage.models = parseCursorEvents(events, usage.history)
        usage.today = todayFromHistory(usage.history, now)
      } catch (err) {
        if ((err as { status?: number }).status === 401) return { ...usage, error: 'tokenExpired' }
        core.logger.warn('agent-usage: Cursor events request failed', {
          message: err instanceof Error ? err.message : String(err),
        })
        usage.today = emptyTotals()
      }
      return usage
    } catch (err) {
      core.logger.warn('agent-usage: Cursor usage request failed', {
        message: err instanceof Error ? err.message : String(err),
      })
      return { ...usage, error: 'requestFailed' }
    }
  }

  // ── OpenCode ───────────────────────────────────────────────────────────────

  async function opencode(now: number, _todayStart: number): Promise<AgentUsage | null> {
    const db = `${home}/.local/share/opencode/opencode.db`
    if (!(await exists(db))) return null
    const usage = baseUsage('opencode', now)
    const since = historySince(now)
    try {
      const res = await core.shell.exec('sqlite3', [
        '-readonly',
        '-json',
        db,
        opencodeHistorySql(since),
      ])
      if (res.code !== 0) throw new Error(res.stderr?.trim() || `sqlite3 exited with ${res.code}`)
      usage.today = parseOpencodeHistory(res.stdout, usage.history, now)
      return usage
    } catch (err) {
      core.logger.warn('agent-usage: could not read the OpenCode database', {
        message: err instanceof Error ? err.message : String(err),
      })
      return { ...usage, error: 'unreadable' }
    }
  }

  // ── Channel ────────────────────────────────────────────────────────────────

  async function collect(): Promise<UsageResult> {
    const now = Date.now()
    const since = localDayStart(now)
    const agents = await Promise.all([
      claude(now, since),
      cursor(now, since),
      codex(now),
      opencode(now, since),
    ])
    return { agents: agents.filter((a): a is AgentUsage => a !== null), checkedAt: now }
  }

  core.ipc.handle('usage', async (payload: unknown): Promise<UsageResult> => {
    const force = (payload as UsagePayload | null | undefined)?.force === true
    if (!force && cache && Date.now() - cache.checkedAt < CACHE_MS) return cache
    if (pending) return pending
    pending = collect()
    try {
      cache = await pending
      return cache
    } finally {
      pending = null
    }
  })
}
