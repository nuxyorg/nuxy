import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { AgentUsage, TokenTotals, UsagePayload, UsageResult } from './types.ts'
import { CLAUDE_USAGE_URL, parseClaudeLimits, sumClaudeTokens } from './utils/claude.ts'
import { codexWindows, parseCodexSession, type CodexSession } from './utils/codex.ts'
import { opencodeTodaySql, parseOpencodeRows } from './utils/opencode.ts'
import { dayDirParts, emptyTotals, localDayStart } from './utils/format.ts'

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

  // ── Claude Code ────────────────────────────────────────────────────────────

  async function claudeTodayTokens(since: number): Promise<TokenTotals> {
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
    return sumClaudeTokens(texts, since)
  }

  async function claude(now: number, since: number): Promise<AgentUsage | null> {
    if (!(await exists(`${home}/.claude`))) return null
    const usage: AgentUsage = {
      id: 'claude',
      plan: null,
      windows: [],
      today: await claudeTodayTokens(since),
      limitsAt: null,
      error: null,
    }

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

    const [y, m, d] = dayDirParts(now)
    const todayDir = `${root}/${y}/${m}/${d}`
    const today = emptyTotals()
    let sawToday = false
    const parsed = new Map<string, CodexSession | null>()
    for (const f of await listDir(todayDir)) {
      if (f.isDir || !f.name.endsWith('.jsonl')) continue
      const path = `${todayDir}/${f.name}`
      const session = await codexReadSession(path)
      parsed.set(path, session)
      if (!session?.totals) continue
      sawToday = true
      today.input += session.totals.input
      today.output += session.totals.output
      today.cacheRead += session.totals.cacheRead
      today.cacheWrite += session.totals.cacheWrite
    }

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
    return {
      id: 'codex',
      plan: typeof limits?.plan_type === 'string' ? limits.plan_type : null,
      windows: codexWindows(limits, now),
      today: sawToday ? today : emptyTotals(),
      limitsAt: latest?.limitsAt ?? null,
      error: null,
    }
  }

  // ── OpenCode ───────────────────────────────────────────────────────────────

  async function opencode(since: number): Promise<AgentUsage | null> {
    const db = `${home}/.local/share/opencode/opencode.db`
    if (!(await exists(db))) return null
    const usage: AgentUsage = {
      id: 'opencode',
      plan: null,
      windows: [],
      today: null,
      limitsAt: null,
      error: null,
    }
    try {
      const res = await core.shell.exec('sqlite3', [
        '-readonly',
        '-json',
        db,
        opencodeTodaySql(since),
      ])
      if (res.code !== 0) throw new Error(res.stderr?.trim() || `sqlite3 exited with ${res.code}`)
      return { ...usage, today: parseOpencodeRows(res.stdout) }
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
    const agents = await Promise.all([claude(now, since), codex(now), opencode(since)])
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
