import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  Match,
  MatchResult,
  Missing,
  RegexSettings,
  RunFlavourPayload,
  RunOutcome,
} from './types.ts'
import { buildReplacement } from './utils/match-kernel.ts'
import { FLAVOUR_FLAGS } from './utils/parse-query.ts'
import { normalizeSettings, SETTING_KEYS } from './utils/settings.ts'
import { parsePattern } from './utils/tokenize.ts'
import {
  grepPattern,
  parseGrep,
  parsePcre2test,
  pcre2testInput,
  type EngineParse,
} from './utils/engines/pcre.ts'
import { parsePython, PYTHON_SCRIPT } from './utils/engines/python.ts'
import { GO_HELPER_SOURCE, GO_HELPER_VERSION, parseGo } from './utils/engines/go.ts'

/** Largest test text sent to another engine (the JS worker has no such limit). */
export const MAX_TEXT = 1024 * 1024
/** At most this many matches are reported. */
export const MATCH_LIMIT = 10_000
/** `core.shell.exec` has no time limit: every engine runs under `timeout`, in seconds. */
export const ENGINE_SECONDS = 3
/** Building the Go helper the first time (module download not needed: stdlib only). */
const GO_BUILD_SECONDS = 120
const MAX_RECENTS = 50
const RECENTS_FILE = 'recents.json'

/** Which package provides each program, for the "required: X" line. */
const PACKAGES: Record<string, string> = {
  pcre2test: 'pcre2',
  grep: 'grep',
  python3: 'python',
  go: 'go',
  timeout: 'coreutils',
}

type Run =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; missing: Missing }

function missing(program: string): Missing {
  const name = program.slice(program.lastIndexOf('/') + 1)
  return { program: name, pkg: PACKAGES[name] ?? name }
}

function validPayload(p: unknown): p is RunFlavourPayload {
  const x = p as RunFlavourPayload | null
  return (
    !!x &&
    (x.flavour === 'pcre' || x.flavour === 'py' || x.flavour === 'go') &&
    typeof x.source === 'string' &&
    typeof x.flags === 'string' &&
    typeof x.text === 'string' &&
    (x.replacement === null || typeof x.replacement === 'string') &&
    [...x.flags].every((f) => FLAVOUR_FLAGS[x.flavour].includes(f))
  )
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'regex-tester' })

  async function run(cmd: string, args: string[], secs: number): Promise<Run> {
    try {
      const res = await core.shell.exec('timeout', ['-k', '1', String(secs), cmd, ...args], {
        maxBuffer: 32 * 1024 * 1024,
      })
      const stderr = res.stderr ?? ''
      // timeout exits 127 when it cannot find the program.
      if (res.code === 127 && /failed to run command|No such file/i.test(stderr)) {
        return { ok: false, missing: missing(cmd) }
      }
      const code = typeof res.code === 'number' ? res.code : 1
      return { ok: true, code, stdout: res.stdout ?? '', stderr }
    } catch (err) {
      core.logger.warn(`regex-tester: timeout unavailable: ${String(err)}`)
      return { ok: false, missing: missing('timeout') }
    }
  }

  /** A private 0700 directory with the inputs as 0600 files; removed afterwards. */
  async function withFiles<T>(
    contents: Record<string, string>,
    fn: (dir: string) => Promise<T>
  ): Promise<T> {
    const dir = await core.fs.mkdtemp('regex-tester-')
    const written: string[] = []
    try {
      for (const [name, data] of Object.entries(contents)) {
        const path = `${dir}/${name}`
        await core.fs.writeFile(path, data, { mode: 0o600 })
        written.push(path)
      }
      return await fn(dir)
    } finally {
      for (const p of written) await core.fs.rm(p).catch(() => undefined)
      await core.fs.rmdir(dir).catch(() => undefined)
    }
  }

  function outcome(r: Run, parse: (stdout: string) => EngineParse): RunOutcome | EngineParse {
    if (!r.ok) return { status: 'missing', missing: [r.missing] }
    if (r.code === 124 || r.code === 137) return { status: 'timeout' }
    return parse(r.stdout)
  }

  async function runPcre(p: RunFlavourPayload, dir: string): Promise<RunOutcome | EngineParse> {
    const names = parsePattern(p.source, 'pcre').groups.map((g) => g.name)
    const r = await run('pcre2test', ['-q', `${dir}/input`], ENGINE_SECONDS)
    if (r.ok || r.missing.program !== 'pcre2test') {
      const res = outcome(r, (out) => parsePcre2test(out, p.text, names))
      if ('ok' in res && !res.ok && res.limit) return { status: 'timeout' }
      return res
    }
    // Fallback: grep -P reports matches only (no groups).
    const g = await run(
      'grep',
      [
        '-P',
        '-z',
        '-o',
        '-b',
        ...(p.flags.includes('i') ? ['-i'] : []),
        '-f',
        `${dir}/grep-pattern`,
        `${dir}/text`,
      ],
      ENGINE_SECONDS
    )
    if (!g.ok) return { status: 'missing', missing: [missing('pcre2test')] }
    if (g.code === 124 || g.code === 137) return { status: 'timeout' }
    if (g.code === 2) {
      if (/support for the -P option is not compiled|invalid option/i.test(g.stderr))
        return { status: 'missing', missing: [missing('pcre2test')] }
      return { ok: false, error: g.stderr.replace(/^grep: /, '').trim() }
    }
    return {
      ok: true,
      matches: parseGrep(g.stdout, p.text, p.flags.includes('g')),
      grep: true,
    } as EngineParse & { grep: true }
  }

  let goHelper: Promise<string | Missing | { error: string }> | null = null
  function ensureGoHelper(): Promise<string | Missing | { error: string }> {
    goHelper ??= (async () => {
      const dir = await core.fs.cacheDir()
      const bin = `${dir}/regex-helper-v${GO_HELPER_VERSION}`
      if (await core.fs.fileExists(bin)) return bin
      const src = `${dir}/regex-helper-v${GO_HELPER_VERSION}.go`
      await core.fs.writeFile(src, GO_HELPER_SOURCE)
      const r = await run('go', ['build', '-o', bin, src], GO_BUILD_SECONDS)
      if (!r.ok) return r.missing
      if (r.code !== 0) return { error: r.stderr.trim() || `go build exited ${r.code}` }
      return bin
    })()
    const pending = goHelper
    // A failed build is retried on the next run (e.g. after installing Go).
    void pending.then((v) => {
      if (typeof v !== 'string' && goHelper === pending) goHelper = null
    })
    return pending
  }

  async function runFlavour(p: RunFlavourPayload): Promise<RunOutcome> {
    const args = [p.flags, String(MATCH_LIMIT)]
    let res: RunOutcome | EngineParse
    if (p.flavour === 'go') {
      const helper = await ensureGoHelper()
      if (typeof helper !== 'string') {
        return 'error' in helper
          ? { status: 'error', message: helper.error }
          : { status: 'missing', missing: [helper] }
      }
      res = await withFiles({ pattern: p.source, text: p.text }, async (dir) =>
        outcome(await run(helper, [dir, ...args], ENGINE_SECONDS), (out) => parseGo(out, p.text))
      )
    } else if (p.flavour === 'py') {
      res = await withFiles({ pattern: p.source, text: p.text }, async (dir) =>
        outcome(
          await run('python3', ['-I', '-c', PYTHON_SCRIPT, dir, ...args], ENGINE_SECONDS),
          (out) => parsePython(out, p.text)
        )
      )
    } else {
      res = await withFiles(
        {
          input: pcre2testInput(p.source, p.flags, p.text),
          'grep-pattern': grepPattern(p.source, p.flags),
          text: p.text,
        },
        (dir) => runPcre(p, dir)
      )
    }
    if ('status' in res) return res
    if (!res.ok) return { status: 'error', message: res.error }
    let matches: Match[] = res.matches
    let truncated = res.truncated === true
    if (matches.length > MATCH_LIMIT) {
      matches = matches.slice(0, MATCH_LIMIT)
      truncated = true
    }
    const result: MatchResult = {
      matches,
      truncated,
      replaced: p.replacement === null ? null : buildReplacement(p.text, matches, p.replacement),
    }
    if ((res as { grep?: boolean }).grep) result.note = 'grepOnly'
    return { status: 'ok', result }
  }

  core.ipc.handle('settings', async (): Promise<RegexSettings> => {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  })

  core.ipc.handle('clipboardText', async (): Promise<string> => {
    try {
      return (await core.clipboard.readText()) ?? ''
    } catch (err) {
      core.logger.warn(`regex-tester: clipboard: ${String(err)}`)
      return ''
    }
  })

  core.ipc.handle('runFlavour', async (payload: unknown): Promise<RunOutcome> => {
    if (!validPayload(payload)) return { status: 'error', message: 'invalid request' }
    if (payload.text.length > MAX_TEXT) return { status: 'error', message: 'text too large' }
    try {
      return await runFlavour(payload)
    } catch (err) {
      core.logger.warn(`regex-tester: ${payload.flavour}: ${String(err)}`)
      return { status: 'error', message: err instanceof Error ? err.message : String(err) }
    }
  })

  async function readRecents(): Promise<string[]> {
    const data = await core.storage.read<unknown>(RECENTS_FILE).catch(() => null)
    return Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : []
  }

  core.ipc.handle('recents', async (): Promise<string[]> => readRecents())

  core.ipc.handle('addRecent', async (payload: unknown): Promise<string[]> => {
    const query = (payload as { query?: unknown } | null)?.query
    const list = await readRecents()
    if (typeof query !== 'string' || !query.trim() || query.length > 4096) return list
    const next = [query, ...list.filter((q) => q !== query)].slice(0, MAX_RECENTS)
    await core.storage.write(RECENTS_FILE, next)
    return next
  })
}
