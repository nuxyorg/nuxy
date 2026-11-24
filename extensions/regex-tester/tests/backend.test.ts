// cspell:words aaab
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { execFile, execFileSync } from 'node:child_process'
import * as nodeFs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register, MAX_TEXT, ENGINE_SECONDS } from '../backend.ts'
import manifest from '../manifest.json'
import type { RunFlavourPayload, RunOutcome } from '../types.ts'

type ExecResult = { stdout: string; stderr?: string; code: number }
type Handler = (args: string[]) => ExecResult | Promise<ExecResult>

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let programs: Record<string, Handler>
let calls: Array<{ prog: string; args: string[]; secs: number }>
let files: Map<string, string>
let storage: Map<string, unknown>

const MISSING = (prog: string): ExecResult => ({
  stdout: '',
  stderr: `timeout: failed to run command '${prog}': No such file or directory`,
  code: 127,
})

function setup(): void {
  calls = []
  files = new Map()
  storage = new Map()
  programs = {}
  ;({ core, handlers } = createMockCore({
    shell: {
      open: vi.fn(),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , secs, prog, ...rest] = args
        calls.push({ prog, args: rest, secs: Number(secs) })
        const h = programs[prog]
        return h ? h(rest) : MISSING(prog)
      }),
    },
    fs: {
      mkdtemp: vi.fn(async () => '/tmp/regex-tester-abc'),
      writeFile: vi.fn(async (p: string, data: string) => void files.set(p, data)),
      rm: vi.fn(async (p: string) => void files.delete(p)),
      rmdir: vi.fn(async () => {}),
      fileExists: vi.fn(async (p: string) => files.has(p)),
      cacheDir: vi.fn(async () => '/home/user/.cache/nuxy/ext/com.nuxy.regex-tester'),
    },
    storage: {
      read: vi.fn(async (f: string) => storage.get(f) ?? null),
      write: vi.fn(async (f: string, d: unknown) => void storage.set(f, d)),
    },
    clipboard: { readText: vi.fn(async () => 'copied text') },
  }))
  register(core)
}

const run = (p: Partial<RunFlavourPayload>): Promise<RunOutcome> =>
  handlers.runFlavour({
    flavour: 'py',
    source: 'a',
    flags: 'g',
    text: 'aa',
    replacement: null,
    ...p,
  })

describe('regex-tester backend', () => {
  beforeEach(setup)

  it('registers the tool and private channels only', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'regex-tester' })
    expect(Object.keys(handlers).sort()).toEqual(
      ['addRecent', 'clipboardText', 'recents', 'runFlavour', 'settings'].sort()
    )
    expect(manifest.permissions.sort()).toEqual(['clipboard', 'fs', 'shell', 'storage'])
  })

  it('reads the clipboard text', async () => {
    expect(await handlers.clipboardText()).toBe('copied text')
  })

  it('reads and normalises the settings', async () => {
    core.settings.read.mockImplementation(async (k: string) =>
      k === 'timeoutMs' ? '500' : k === 'defaultFlags' ? 'gi' : null
    )
    expect(await handlers.settings()).toEqual({
      defaultFlags: 'gi',
      timeoutMs: 500,
      defaultFlavour: 'js',
      codeLanguage: 'js',
    })
  })

  it('keeps at most 50 recents, newest first, without duplicates', async () => {
    for (let i = 0; i < 55; i++) await handlers.addRecent({ query: `/p${i}/g` })
    await handlers.addRecent({ query: '/p10/g' })
    const recents = (await handlers.recents()) as string[]
    expect(recents).toHaveLength(50)
    expect(recents[0]).toBe('/p10/g')
    expect(recents.filter((r) => r === '/p10/g')).toHaveLength(1)
    await handlers.addRecent({ query: '' })
    expect(((await handlers.recents()) as string[])[0]).toBe('/p10/g')
  })

  describe('runFlavour', () => {
    it('passes the pattern and text through private files, never argv, then removes them', async () => {
      let seen: Map<string, string> | null = null
      programs.python3 = (args) => {
        seen = new Map(files)
        expect(args.join(' ')).not.toContain('secret-pattern')
        expect(args.join(' ')).not.toContain('secret-text')
        return {
          stdout: JSON.stringify({ ok: true, names: [], matches: [], truncated: false }),
          code: 0,
        }
      }
      const out = await run({ source: 'secret-pattern', text: 'secret-text' })
      expect(out).toEqual({
        status: 'ok',
        result: { matches: [], truncated: false, replaced: null },
      })
      expect(seen!.get('/tmp/regex-tester-abc/pattern')).toBe('secret-pattern')
      expect(seen!.get('/tmp/regex-tester-abc/text')).toBe('secret-text')
      expect(core.fs.writeFile).toHaveBeenCalledWith(
        '/tmp/regex-tester-abc/pattern',
        'secret-pattern',
        { mode: 0o600 }
      )
      expect(files.size).toBe(0)
      expect(core.fs.rmdir).toHaveBeenCalledWith('/tmp/regex-tester-abc')
    })

    it('every engine runs with its own time limit', async () => {
      programs.python3 = () => ({
        stdout: JSON.stringify({ ok: true, names: [], matches: [], truncated: false }),
        code: 0,
      })
      await run({})
      expect(calls[0]).toMatchObject({ prog: 'python3', secs: ENGINE_SECONDS })
    })

    it('timeout exit 124 is "too long"', async () => {
      programs.python3 = () => ({ stdout: '', code: 124 })
      expect(await run({})).toEqual({ status: 'timeout' })
    })

    it('a missing engine is "required: X", not a crash', async () => {
      expect(await run({ flavour: 'py' })).toEqual({
        status: 'missing',
        missing: [{ program: 'python3', pkg: 'python' }],
      })
      expect(await run({ flavour: 'pcre' })).toEqual({
        status: 'missing',
        missing: [{ program: 'pcre2test', pkg: 'pcre2' }],
      })
      expect(await run({ flavour: 'go' })).toEqual({
        status: 'missing',
        missing: [{ program: 'go', pkg: 'go' }],
      })
    })

    it('PCRE falls back to grep -P (matches only) when pcre2test is missing', async () => {
      programs.grep = (args) => {
        expect(args).toContain('-P')
        return { stdout: '0:a\u00001:a\u0000', code: 0 }
      }
      const out = await run({ flavour: 'pcre' })
      expect(out.status).toBe('ok')
      if (out.status !== 'ok') return
      expect(out.result.matches.map((m) => [m.start, m.end])).toEqual([
        [0, 1],
        [1, 2],
      ])
      expect(out.result.note).toBe('grepOnly')
    })

    it('builds the Go helper once, in the cache directory', async () => {
      let builds = 0
      programs.go = (args) => {
        builds++
        expect(args[0]).toBe('build')
        files.set(args[2], 'binary')
        return { stdout: '', code: 0 }
      }
      const helper = '/home/user/.cache/nuxy/ext/com.nuxy.regex-tester/regex-helper-v1'
      programs[helper] = () => ({
        stdout: JSON.stringify({ ok: true, names: [], matches: [[0, 1]], truncated: false }),
        code: 0,
      })
      expect((await run({ flavour: 'go' })).status).toBe('ok')
      expect((await run({ flavour: 'go' })).status).toBe('ok')
      expect(builds).toBe(1)
    })

    it('computes the replacement preview from the engine matches', async () => {
      programs.python3 = () => ({
        stdout: JSON.stringify({
          ok: true,
          names: [null],
          matches: [[0, 1, [[0, 1]]]],
          truncated: false,
        }),
        code: 0,
      })
      const out = await run({ source: '(a)', text: 'ab', replacement: '<$1>' })
      expect(out.status === 'ok' && out.result.replaced).toEqual({
        text: '<a>b',
        spans: [{ start: 0, end: 3 }],
      })
    })

    it('rejects bad payloads and oversized text', async () => {
      expect(await run({ flavour: 'js' as never })).toMatchObject({ status: 'error' })
      expect(await run({ flags: 'g;rm' })).toMatchObject({ status: 'error' })
      expect(await run({ text: 'x'.repeat(MAX_TEXT + 1) })).toMatchObject({ status: 'error' })
      expect(calls).toHaveLength(0)
    })

    it('passes engine errors through', async () => {
      programs.python3 = () => ({ stdout: '{"ok":false,"error":"unbalanced"}', code: 0 })
      expect(await run({})).toEqual({ status: 'error', message: 'unbalanced' })
    })
  })
})

// ── Real engines (smoke test, skipped when a program is missing) ──────────────

function has(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

function realCore(): { core: any; handlers: Record<string, (p?: any) => Promise<any>> } {
  const cache = join(tmpdir(), 'regex-tester-test-cache')
  return createMockCore({
    shell: {
      exec: (cmd: string, args: string[], opts?: { maxBuffer?: number }) =>
        new Promise((resolve, reject) => {
          execFile(
            cmd,
            args,
            { maxBuffer: opts?.maxBuffer ?? 1024 * 1024 },
            (err, stdout, stderr) => {
              if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') reject(err)
              else
                resolve({
                  stdout: stdout ?? '',
                  stderr: stderr ?? '',
                  code: (err as any)?.code ?? (err ? 1 : 0),
                })
            }
          )
        }),
    },
    fs: {
      mkdtemp: (prefix: string) => nodeFs.mkdtemp(join(tmpdir(), prefix)),
      writeFile: (p: string, d: string, o?: { mode?: number }) =>
        nodeFs.writeFile(p, d, { mode: o?.mode }),
      rm: (p: string) => nodeFs.unlink(p),
      rmdir: (p: string) => nodeFs.rmdir(p),
      fileExists: async (p: string) => existsSync(p),
      cacheDir: async () => (await nodeFs.mkdir(cache, { recursive: true }), cache),
    },
  }) as any
}

describe.each([
  ['pcre', has('pcre2test', ['-version'])],
  ['py', has('python3', ['--version'])],
  ['go', has('go', ['version'])],
] as const)('real %s engine', (flavour, available) => {
  it.skipIf(!available)(
    'matches groups with offsets, and reports a bad pattern',
    async () => {
      const { core: c, handlers: h } = realCore()
      register(c)
      const named = flavour === 'py' ? '(?P<w>[a-zé]+)(\\d)?' : '(?P<w>[a-zé]+)(\\d)?'
      const out = (await h.runFlavour({
        flavour,
        source: named,
        flags: 'g',
        text: '😀 ab1 é\ncd',
        replacement: '[$1]',
      })) as RunOutcome
      expect(out.status).toBe('ok')
      if (out.status !== 'ok') return
      expect(out.result.matches.map((m) => [m.start, m.end, m.text])).toEqual([
        [3, 6, 'ab1'],
        [7, 8, 'é'],
        [9, 11, 'cd'],
      ])
      expect(out.result.matches[0].groups.map((g) => [g.name, g.value])).toEqual([
        ['w', 'ab'],
        [null, '1'],
      ])
      expect(out.result.matches[1].groups[1].value).toBeNull()
      expect(out.result.replaced?.text).toBe('😀 [ab] [é]\n[cd]')

      const bad = (await h.runFlavour({
        flavour,
        source: '(',
        flags: 'g',
        text: 'x',
        replacement: null,
      })) as RunOutcome
      expect(bad.status).toBe('error')
    },
    150_000
  )
})

describe('real PCRE vs JS on a possessive quantifier (phase 3)', () => {
  it.skipIf(!has('pcre2test', ['-version']))(
    'a++b matches in PCRE, is an error in JS',
    async () => {
      const { core: c, handlers: h } = realCore()
      register(c)
      const out = (await h.runFlavour({
        flavour: 'pcre',
        source: 'a++b',
        flags: 'g',
        text: 'aaab',
        replacement: null,
      })) as RunOutcome
      expect(out.status === 'ok' && out.result.matches.map((m) => m.text)).toEqual(['aaab'])
      // a++a can never match in PCRE: the possessive a++ never gives one back.
      const none = (await h.runFlavour({
        flavour: 'pcre',
        source: 'a++a',
        flags: 'g',
        text: 'aaa',
        replacement: null,
      })) as RunOutcome
      expect(none.status === 'ok' && none.result.matches).toEqual([])
      const possessive = 'a++b'
      expect(() => new RegExp(possessive)).toThrow(SyntaxError)
    }
  )
})
