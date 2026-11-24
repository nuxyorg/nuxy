import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import type { UsageResult } from '../types.ts'

const HOME = '/home/user'
const NOW = new Date(2026, 10, 18, 15, 0).getTime()
const TODAY = new Date(2026, 10, 18, 10, 0).getTime()
const YESTERDAY = new Date(2026, 10, 17, 10, 0).getTime()

interface VFile {
  content: string
  mtimeMs: number
}

/** A tiny in-memory file system behind core.fs. */
function mountFs(core: any, files: Record<string, VFile>): void {
  const isDir = (p: string) => Object.keys(files).some((f) => f.startsWith(p + '/'))
  core.fs.fileExists.mockImplementation(async (p: string) => p in files || isDir(p))
  core.fs.readFile.mockImplementation(async (p: string) => {
    if (!(p in files)) throw new Error(`ENOENT: ${p}`)
    return files[p].content
  })
  core.fs.stat.mockImplementation(async (p: string) => {
    if (p in files)
      return { isDir: false, size: files[p].content.length, mtimeMs: files[p].mtimeMs }
    if (isDir(p)) return { isDir: true, size: 0, mtimeMs: 0 }
    throw new Error(`ENOENT: ${p}`)
  })
  core.fs.readDir.mockImplementation(async (p: string) => {
    if (!isDir(p)) throw new Error(`ENOENT: ${p}`)
    const names = new Map<string, boolean>()
    for (const f of Object.keys(files)) {
      if (!f.startsWith(p + '/')) continue
      const [name, ...rest] = f.slice(p.length + 1).split('/')
      names.set(name, rest.length > 0)
    }
    return [...names].map(([name, dir]) => ({ name, isDir: dir }))
  })
}

const claudeCreds = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken: 'secret-token',
      expiresAt: NOW + 3_600_000,
      subscriptionType: 'pro',
      ...over,
    },
  })

const claudeMsg = (id: string, input: number, output: number, at = TODAY) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date(at).toISOString(),
    message: { id, usage: { input_tokens: input, output_tokens: output } },
  })

const codexLine = (input: number, cached: number, output: number, limits: unknown) =>
  JSON.stringify({
    timestamp: new Date(TODAY).toISOString(),
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
        },
      },
      rate_limits: limits,
    },
  })

const CODEX_LIMITS = {
  primary: { used_percent: 25, window_minutes: 300, resets_at: Math.floor(NOW / 1000) + 3600 },
  secondary: null,
  plan_type: 'plus',
}

const CLAUDE_API = {
  five_hour: { utilization: 42, resets_at: new Date(NOW + 7_200_000).toISOString() },
  seven_day: { utilization: 10, resets_at: new Date(NOW + 86_400_000).toISOString() },
}

const CURSOR_DB = `${HOME}/.config/Cursor/User/globalStorage/state.vscdb`
const CURSOR_JWT = 'eyJhbGciOiJIUzI1NiJ9.e30.sig'
const CURSOR_LIMITS = {
  billingCycleStart: String(NOW - 86_400_000),
  billingCycleEnd: String(NOW + 2_592_000_000),
  planUsage: {
    totalPercentUsed: 9.5,
    autoPercentUsed: 5,
    apiPercentUsed: 80,
  },
}
const CURSOR_EVENTS = {
  totalUsageEventsCount: 1,
  usageEventsDisplay: [
    {
      timestamp: String(TODAY),
      model: 'default',
      tokenUsage: {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 50,
        cacheWriteTokens: 10,
        totalCents: 123,
      },
    },
  ],
}

function mockShell(core: any): void {
  core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
    if (cmd === 'secret-tool') return { stdout: 'test-password', code: 0 }
    if (cmd === 'sqlite3' && args.includes(CURSOR_DB)) {
      return {
        stdout: JSON.stringify([
          { key: 'cursorAuth/accessToken', value: CURSOR_JWT },
          { key: 'cursorAuth/stripeMembershipType', value: 'pro' },
        ]),
        code: 0,
      }
    }
    if (cmd === 'sqlite3') {
      // OpenCode history rows (local day of NOW = 2026-11-18)
      return {
        stdout: JSON.stringify([
          {
            day: '2026-11-18',
            input: 7,
            output: 3,
            cache_read: 0,
            cache_write: 0,
            cost: 0.5,
            requests: 2,
          },
        ]),
        code: 0,
      }
    }
    return { stdout: '', code: 1 }
  })
}

function mockFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string) => {
    if (String(url).includes('anthropic.com')) {
      return new Response(JSON.stringify(CLAUDE_API), { status: 200 })
    }
    if (String(url).includes('GetCurrentPeriodUsage')) {
      return new Response(JSON.stringify(CURSOR_LIMITS), { status: 200 })
    }
    if (String(url).includes('GetFilteredUsageEvents')) {
      return new Response(JSON.stringify(CURSOR_EVENTS), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  })
}

function fullFs(): Record<string, VFile> {
  return {
    [`${HOME}/.claude/.credentials.json`]: { content: claudeCreds(), mtimeMs: TODAY },
    [`${HOME}/.claude/projects/p1/a.jsonl`]: {
      content: [claudeMsg('m1', 10, 1), claudeMsg('m2', 20, 2)].join('\n'),
      mtimeMs: TODAY,
    },
    [`${HOME}/.claude/projects/p1/a/subagents/sub.jsonl`]: {
      content: claudeMsg('m3', 5, 5),
      mtimeMs: TODAY,
    },
    // Older than the 7-day history window: never read.
    [`${HOME}/.claude/projects/p2/old.jsonl`]: {
      content: claudeMsg('m4', 1000, 1000, NOW - 30 * 86_400_000),
      mtimeMs: NOW - 30 * 86_400_000,
    },
    [`${HOME}/.codex/sessions/2026/11/18/rollout-b.jsonl`]: {
      content: codexLine(500, 300, 50, CODEX_LIMITS),
      mtimeMs: TODAY,
    },
    [`${HOME}/.codex/sessions/2026/11/18/rollout-a.jsonl`]: {
      content: codexLine(100, 0, 10, null),
      mtimeMs: TODAY,
    },
    [`${HOME}/.codex/sessions/2026/11/17/rollout-old.jsonl`]: {
      content: codexLine(9999, 0, 9999, null),
      mtimeMs: YESTERDAY,
    },
    [`${HOME}/.local/share/opencode/opencode.db`]: { content: 'sqlite', mtimeMs: TODAY },
  }
}

describe('agent-usage backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any) => Promise<any>>
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    ;({ core, handlers } = createMockCore())
    fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    mockShell(core)
    mountFs(core, fullFs())
    register(core)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const usage = (payload?: unknown) => handlers.usage(payload) as Promise<UsageResult>
  const agent = (res: UsageResult, id: string) => res.agents.find((a) => a.id === id)!

  it('registers as a tool', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'agent-usage' })
  })

  it('reports Claude limits from the OAuth usage endpoint and today’s tokens', async () => {
    const res = await usage()
    expect(res.checkedAt).toBe(NOW)
    const claude = agent(res, 'claude')
    expect(claude.plan).toBe('pro')
    expect(claude.error).toBeNull()
    expect(claude.limitsAt).toBe(NOW)
    expect(claude.windows.map((w) => [w.kind, w.usedPercent])).toEqual([
      ['session', 42],
      ['weekly', 10],
    ])
    expect(claude.today).toEqual({
      input: 35,
      output: 8,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    })
    expect(claude.history).toHaveLength(7)
    expect(claude.history[claude.history.length - 1].totals.input).toBe(35)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/api/oauth/usage')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token')
    expect(core.fs.readFile).not.toHaveBeenCalledWith(
      `${HOME}/.claude/projects/p2/old.jsonl`,
      'utf8'
    )
  })

  it('never logs the Claude token', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    await usage()
    const logged = JSON.stringify([core.logger.warn.mock.calls, core.logger.error.mock.calls])
    expect(logged).not.toContain('secret-token')
  })

  it('does not call the endpoint with an expired token', async () => {
    mountFs(core, {
      ...fullFs(),
      [`${HOME}/.claude/.credentials.json`]: {
        content: claudeCreds({ expiresAt: NOW - 1 }),
        mtimeMs: TODAY,
      },
    })
    const claude = agent(await usage(), 'claude')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(claude.error).toBe('tokenExpired')
    expect(claude.windows).toEqual([])
    expect(claude.today?.input).toBe(35)
  })

  it('maps HTTP 401 to tokenExpired and other failures to requestFailed', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    expect(agent(await usage({ force: true }), 'claude').error).toBe('tokenExpired')
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }))
    expect(agent(await usage({ force: true }), 'claude').error).toBe('requestFailed')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(agent(await usage({ force: true }), 'claude').error).toBe('requestFailed')
  })

  it('reports notLoggedIn when Claude Code has no credentials', async () => {
    const fs = fullFs()
    delete fs[`${HOME}/.claude/.credentials.json`]
    mountFs(core, fs)
    const claude = agent(await usage(), 'claude')
    expect(claude.error).toBe('notLoggedIn')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports Codex limits from the newest session and today’s sessions’ tokens', async () => {
    const codex = agent(await usage(), 'codex')
    expect(codex.plan).toBe('plus')
    expect(codex.error).toBeNull()
    expect(codex.limitsAt).toBe(TODAY)
    expect(codex.windows).toEqual([
      expect.objectContaining({ kind: 'session', usedPercent: 25, resetsAt: NOW + 3_600_000 }),
    ])
    // b: 200 uncached + 300 cached, 50 out; a: 100 uncached, 10 out. Yesterday is ignored.
    expect(codex.today).toEqual({
      input: 300,
      output: 60,
      cacheRead: 300,
      cacheWrite: 0,
      costUsd: null,
    })
  })

  it('reports OpenCode tokens and cost through sqlite3, read-only', async () => {
    const opencode = agent(await usage(), 'opencode')
    expect(opencode.windows).toEqual([])
    expect(opencode.today).toEqual({
      input: 7,
      output: 3,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: 0.5,
    })
    const [cmd, args] = core.shell.exec.mock.calls[0]
    expect(cmd).toBe('sqlite3')
    expect(args.slice(0, 3)).toEqual([
      '-readonly',
      '-json',
      `${HOME}/.local/share/opencode/opencode.db`,
    ])
  })

  it('marks OpenCode unreadable when sqlite3 fails', async () => {
    core.shell.exec.mockRejectedValue(new Error('spawn sqlite3 ENOENT'))
    const opencode = agent(await usage(), 'opencode')
    expect(opencode.error).toBe('unreadable')
    expect(opencode.today).toBeNull()
  })

  it('leaves out agents that are not installed', async () => {
    mountFs(core, {
      [`${HOME}/.codex/sessions/2026/11/18/rollout-b.jsonl`]: {
        content: codexLine(1, 0, 1, CODEX_LIMITS),
        mtimeMs: TODAY,
      },
    })
    expect((await usage()).agents.map((a) => a.id)).toEqual(['codex'])
  })

  it('caches the result for a minute unless forced', async () => {
    await usage()
    await usage()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await usage({ force: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.setSystemTime(NOW + 61_000)
    await usage()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('reports Cursor plan limits, history and today’s tokens from the DashboardService', async () => {
    mountFs(core, { ...fullFs(), [CURSOR_DB]: { content: 'sqlite', mtimeMs: TODAY } })
    const cursor = agent(await usage({ force: true }), 'cursor')
    expect(cursor.plan).toBe('pro')
    expect(cursor.error).toBeNull()
    expect(cursor.limitsAt).toBe(NOW)
    expect(cursor.windows.map((w) => [w.id, w.usedPercent])).toEqual([
      ['monthly', 9.5],
      ['auto', 5],
      ['api', 80],
    ])
    expect(cursor.today).toMatchObject({
      input: 100,
      output: 20,
      cacheRead: 50,
      cacheWrite: 10,
    })
    expect(cursor.today?.costUsd).toBeCloseTo(1.23)
    expect(cursor.models?.[0]?.model).toBe('default')
    expect(cursor.history[cursor.history.length - 1].totals.input).toBe(100)
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('GetCurrentPeriodUsage'))).toBe(true)
    expect(urls.some((u) => u.includes('GetFilteredUsageEvents'))).toBe(true)
  })

  it('decrypts a cursor-safe-storage token with the Chromium Safe Storage password', async () => {
    const sealed =
      'cursor-safe-storage:v1:djExgxMislcwUCy+LHdJb/OPkulSmBAWYreoFJNxyjoSt8jFjqHXi+4jTeGBvn/EkKMT'
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'secret-tool') return { stdout: 'test-password', code: 0 }
      if (cmd === 'sqlite3' && args.includes(CURSOR_DB)) {
        return {
          stdout: JSON.stringify([
            { key: 'cursorAuth/accessToken', value: sealed },
            { key: 'cursorAuth/stripeMembershipType', value: 'pro' },
          ]),
          code: 0,
        }
      }
      return { stdout: '[]', code: 0 }
    })
    mountFs(core, { [CURSOR_DB]: { content: 'sqlite', mtimeMs: TODAY } })
    const cursor = agent(await usage({ force: true }), 'cursor')
    expect(cursor.error).toBeNull()
    const authHeader = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(authHeader.Authorization).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig')
  })

  it('marks Cursor unreadable when the Safe Storage password is missing', async () => {
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'secret-tool') return { stdout: '', code: 1 }
      if (cmd === 'sqlite3' && args.includes(CURSOR_DB)) {
        return {
          stdout: JSON.stringify([
            {
              key: 'cursorAuth/accessToken',
              value: 'cursor-safe-storage:v1:djExAAAA',
            },
          ]),
          code: 0,
        }
      }
      return { stdout: '[]', code: 0 }
    })
    mountFs(core, { [CURSOR_DB]: { content: 'sqlite', mtimeMs: TODAY } })
    const cursor = agent(await usage({ force: true }), 'cursor')
    expect(cursor.error).toBe('unreadable')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
