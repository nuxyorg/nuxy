/**
 * Runs UNLOCK_SCRIPT with a real `sh`, `cat` and `pkill`, and fake `zenity` / `keepassxc-cli`
 * on PATH: the pipeline's exit behavior cannot be checked with a mocked spawn.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildShellApi } from '../../../packages/extension-host/src/proxy-shell.ts'
import { CliSession } from '../utils/cli-session.ts'

const SH = process.platform === 'linux' || process.platform === 'darwin'

let dir: string
let oldPath: string | undefined

function script(name: string, body: string): void {
  const file = join(dir, name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
}

/** A fake cli: checks the password line, then answers `ls` until EOF. */
const FAKE_CLI = `
IFS= read -r pw || exit 1
[ "$pw" = "right" ] || exit 1
printf 'db.kdbx> '
while IFS= read -r line; do
  printf '%s\\n' "$line"
  [ "$line" = "ls" ] && printf 'GitHub\\n'
  printf 'db.kdbx> '
done
`

describe.runIf(SH)('UNLOCK_SCRIPT (real sh)', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nuxy-kp-'))
    oldPath = process.env.PATH
    script('keepassxc-cli', FAKE_CLI)
  })

  afterAll(() => {
    process.env.PATH = oldPath
    rmSync(dir, { recursive: true, force: true })
  })

  function session(password: string | null): CliSession {
    script('zenity', password === null ? 'exit 1' : `printf '%s\\n' '${password}'`)
    process.env.PATH = `${dir}:${oldPath}`
    return new CliSession(buildShellApi(() => {}).spawn, { timeoutMs: 3000 })
  }

  it('unlocks, answers a command, and exits when stdin closes', async () => {
    const s = session('right')
    expect(await s.unlock(join(dir, 'db.kdbx'), 'T')).toEqual({ ok: true })
    expect(await s.run(['ls'])).toBe('GitHub\n')
    const locked = new Promise<void>((resolve) => s.onLock(resolve))
    s.lock()
    await locked
    expect(s.state).toBe('locked')
  })

  it('a wrong password ends the script (cat must not keep it alive)', async () => {
    const s = session('wrong')
    const result = await Promise.race([
      s.unlock(join(dir, 'db.kdbx'), 'T'),
      new Promise((resolve) => setTimeout(() => resolve('hung'), 2500)),
    ])
    expect(result).toEqual({ ok: false, reason: 'failed' })
  })

  it('a dismissed dialog is "cancelled"', async () => {
    const s = session(null)
    expect(await s.unlock(join(dir, 'db.kdbx'), 'T')).toEqual({ ok: false, reason: 'cancelled' })
  })
})
