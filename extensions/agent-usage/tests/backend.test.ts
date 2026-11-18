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
    // Not touched today: never read.
    [`${HOME}/.claude/projects/p2/old.jsonl`]: {
      content: claudeMsg('m4', 1000, 1000, YESTERDAY),
      mtimeMs: YESTERDAY,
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
    fetchMock = vi.fn(async () => new Response(JSON.stringify(CLAUDE_API), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    core.shell.exec.mockResolvedValue({
      stdout: JSON.stringify([{ input: 7, output: 3, cache_read: 0, cache_write: 0, cost: 0.5 }]),
      code: 0,
    })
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
})
