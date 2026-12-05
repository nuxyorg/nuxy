// cspell:words Şirket
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { SpawnHandle } from '@nuxyorg/core'
import { createKeepassxc } from '../backend.ts'
import { UNLOCK_SCRIPT } from '../utils/cli-session.ts'
import type { CopyResult, EntryDetails, ListResult, Status } from '../types.ts'

const SECRET = 'hunter2'
const TOTP = '123456'

/** What the fake cli prints per command line. */
const ANSWERS: Record<string, string> = {
  'ls -R -f': 'GitHub\nWork/\nWork/Mail Şirket\nEmpty\n',
  'show -a UserName -a URL "GitHub"': 'alice\nhttps://github.com\n',
  'show -a UserName -a URL "Work/Mail Şirket"': 'bob\n\n',
  'show -a UserName -a URL "Empty"': '\n\n',
  'show -s -a Password "GitHub"': `${SECRET}\n`,
  'show -s -a Password "Empty"': '\n',
  'show -t "GitHub"': `${TOTP}\n`,
  'show -t "Empty"': '',
}

interface FakeProc {
  cmd: string
  args: string[]
  opts?: { stdin?: boolean }
  stdin: string[]
  ended: boolean
  killed: boolean
  print: (s: string) => void
  exit: (code: number | null) => void
}

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let procs: FakeProc[]
let settings: Record<string, unknown>
let wlCopyCode: number
/** Exit code of the unlock script before its first prompt; null = it unlocks. */
let unlockExit: number | null
let concealed: boolean

function fakeSpawn(cmd: string, args: string[], opts?: { stdin?: boolean }): SpawnHandle {
  let onData: (s: string) => void = () => {}
  let onClose: (c: number | null) => void = () => {}
  const p: FakeProc = {
    cmd,
    args,
    opts,
    stdin: [],
    ended: false,
    killed: false,
    print: (s) => onData(s),
    exit: (c) => onClose(c),
  }
  procs.push(p)
  const isCli = cmd === 'sh' && args[1] === UNLOCK_SCRIPT
  const prompt = isCli ? `${args[3].slice(args[3].lastIndexOf('/') + 1)}> ` : ''
  const handle: SpawnHandle = {
    onData: (h) => {
      onData = h
      if (isCli && unlockExit === null) queueMicrotask(() => p.print(prompt))
    },
    onClose: (h) => {
      onClose = h
      if (isCli && unlockExit !== null) {
        const code = unlockExit
        queueMicrotask(() => p.exit(code))
      }
      if (cmd === 'wl-copy') queueMicrotask(() => p.exit(wlCopyCode))
    },
    kill: () => {
      p.killed = true
    },
  }
  if (opts?.stdin) {
    handle.write = (t) => {
      p.stdin.push(t)
      if (isCli) {
        const line = t.replace(/\n$/, '')
        p.print(`${line}\n${ANSWERS[line] ?? ''}${prompt}`)
      }
    }
    handle.end = () => {
      p.ended = true
      if (isCli) queueMicrotask(() => p.exit(0))
    }
  }
  return handle
}

const cli = () => procs.find((p) => p.cmd === 'sh')!
const cliLines = () => cli().stdin.map((l) => l.replace(/\n$/, ''))
const byCmd = (cmd: string) => procs.filter((p) => p.cmd === cmd)

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

async function unlock(): Promise<void> {
  await handlers.unlock()
  await flush()
}

beforeEach(() => {
  procs = []
  settings = { databasePath: '~/keepass/my db.kdbx' }
  wlCopyCode = 0
  unlockExit = null
  concealed = true
  ;({ core, handlers } = createMockCore({
    shell: { spawn: vi.fn(fakeSpawn), open: vi.fn().mockResolvedValue(undefined) },
    settings: { read: vi.fn(async (k: string) => settings[k] ?? null) },
    fs: {
      fileExists: vi.fn().mockResolvedValue(true),
      homedir: vi.fn().mockReturnValue('/home/user'),
    },
    clipboard: {
      writeText: vi.fn().mockResolvedValue(undefined),
      readTextInfo: vi.fn(async () => ({ text: '', concealed })),
    },
    i18n: { locale: 'en', dir: 'ltr', t: vi.fn((k: string) => k) },
  }))
  createKeepassxc(core)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('keepassxc backend', () => {
  it('registers the tool', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'keepassxc' })
  })

  describe('status / unlock', () => {
    it('starts locked and expands ~ in the database path', async () => {
      const s: Status = await handlers.status()
      expect(s).toEqual({ state: 'locked', database: '/home/user/keepass/my db.kdbx', error: null })
    })

    it('without a database path it reports noDatabase and spawns nothing', async () => {
      settings = {}
      const s: Status = await handlers.unlock()
      expect(s.error).toBe('noDatabase')
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('with a missing database file it reports noDatabase', async () => {
      core.fs.fileExists.mockResolvedValue(false)
      const s: Status = await handlers.unlock()
      expect(s.error).toBe('noDatabase')
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('answers "unlocking" at once (the dialog may take longer than an IPC call) and then unlocks', async () => {
      const s: Status = await handlers.unlock()
      expect(s.state).toBe('unlocking')
      expect(cli().args.slice(2)).toEqual([
        'nuxy-keepassxc',
        '/home/user/keepass/my db.kdbx',
        'dialog.unlockTitle',
      ])
      expect(cli().opts).toEqual({ stdin: true })
      await flush()
      expect((await handlers.status()).state).toBe('unlocked')
    })

    it.each([
      [75, 'cancelled'],
      [127, 'missing'],
      [1, 'failed'],
    ])('an unlock that exits %s reports %s', async (code, error) => {
      unlockExit = code
      await unlock()
      const s: Status = await handlers.status()
      expect(s).toMatchObject({ state: 'locked', error })
    })
  })

  describe('list', () => {
    it('is empty while locked', async () => {
      const r: ListResult = await handlers.list({ query: '' })
      expect(r).toMatchObject({ state: 'locked', entries: [], total: 0 })
    })

    it('lists entries once and filters them in the backend', async () => {
      await unlock()
      const all: ListResult = await handlers.list({ query: '' })
      expect(all.entries.map((e) => e.path)).toEqual(['Empty', 'GitHub', 'Work/Mail Şirket'])
      expect(all.total).toBe(3)
      const some: ListResult = await handlers.list({ query: 'şirket' })
      expect(some.entries.map((e) => e.path)).toEqual(['Work/Mail Şirket'])
      expect(cliLines()).toEqual(['ls -R -f'])
    })

    it('reloads on refresh', async () => {
      await unlock()
      await handlers.list({ query: '' })
      await handlers.list({ query: '', refresh: true })
      expect(cliLines()).toEqual(['ls -R -f', 'ls -R -f'])
    })

    it('never sends the query to the cli', async () => {
      await unlock()
      await handlers.list({ query: 'x" \n show -s -a Password GitHub' })
      expect(cliLines()).toEqual(['ls -R -f'])
    })
  })

  describe('details', () => {
    it('shows UserName and URL only, never the password', async () => {
      await unlock()
      const d: EntryDetails = await handlers.details({ path: 'GitHub' })
      expect(d).toEqual({ path: 'GitHub', username: 'alice', url: 'https://github.com' })
      expect(cliLines().some((l) => l.includes('Password') || l.includes('-s'))).toBe(false)
    })

    it('is null while locked', async () => {
      expect(await handlers.details({ path: 'GitHub' })).toBeNull()
    })
  })

  describe('copy', () => {
    it('copies the password through wl-copy --sensitive, never the Nuxy clipboard API', async () => {
      await unlock()
      const r: CopyResult = await handlers.copy({ path: 'GitHub', field: 'password' })
      expect(r).toEqual({ ok: true, clearAfterSec: 10 })
      expect(cliLines()).toContain('show -s -a Password "GitHub"')
      const [wl] = byCmd('wl-copy')
      expect(wl.args).toEqual(['--sensitive'])
      expect(wl.opts).toEqual({ stdin: true })
      expect(wl.stdin).toEqual([SECRET])
      expect(wl.ended).toBe(true)
      expect(core.clipboard.writeText).not.toHaveBeenCalled()
    })

    it('never logs or returns the secret', async () => {
      await unlock()
      const r = await handlers.copy({ path: 'GitHub', field: 'password' })
      expect(JSON.stringify(r)).not.toContain(SECRET)
      const logged = JSON.stringify(
        Object.values(core.logger).flatMap((fn: any) => (fn as any).mock.calls)
      )
      expect(logged).not.toContain(SECRET)
    })

    it('copies the TOTP as a secret too', async () => {
      await unlock()
      const r: CopyResult = await handlers.copy({ path: 'GitHub', field: 'totp' })
      expect(r.ok).toBe(true)
      expect(cliLines()).toContain('show -t "GitHub"')
      expect(byCmd('wl-copy')[0].stdin).toEqual([TOTP])
    })

    it('copies the username as plain text', async () => {
      await unlock()
      const r: CopyResult = await handlers.copy({ path: 'GitHub', field: 'username' })
      expect(r).toEqual({ ok: true, clearAfterSec: 0 })
      expect(core.clipboard.writeText).toHaveBeenCalledWith('alice')
      expect(byCmd('wl-copy')).toEqual([])
    })

    it('reports an empty field without touching the clipboard', async () => {
      await unlock()
      expect(await handlers.copy({ path: 'Empty', field: 'password' })).toEqual({
        ok: false,
        reason: 'empty',
      })
      expect(await handlers.copy({ path: 'Empty', field: 'totp' })).toEqual({
        ok: false,
        reason: 'empty',
      })
      expect(await handlers.copy({ path: 'Empty', field: 'username' })).toEqual({
        ok: false,
        reason: 'empty',
      })
      expect(byCmd('wl-copy')).toEqual([])
    })

    it('reports a failing wl-copy', async () => {
      await unlock()
      wlCopyCode = 1
      expect(await handlers.copy({ path: 'GitHub', field: 'password' })).toEqual({
        ok: false,
        reason: 'clipboard',
      })
    })

    it('is refused while locked', async () => {
      expect(await handlers.copy({ path: 'GitHub', field: 'password' })).toEqual({
        ok: false,
        reason: 'locked',
      })
    })

    it('clears the clipboard after the timeout while it still holds a secret', async () => {
      vi.useFakeTimers()
      await unlock()
      await handlers.copy({ path: 'GitHub', field: 'password' })
      await vi.advanceTimersByTimeAsync(10_000)
      const clears = byCmd('wl-copy').filter((p) => p.args.includes('--clear'))
      expect(clears).toHaveLength(1)
    })

    it('leaves the clipboard alone when the user copied something else since', async () => {
      vi.useFakeTimers()
      await unlock()
      await handlers.copy({ path: 'GitHub', field: 'password' })
      concealed = false
      await vi.advanceTimersByTimeAsync(10_000)
      expect(byCmd('wl-copy').filter((p) => p.args.includes('--clear'))).toEqual([])
    })

    it('a clear timeout of 0 never clears', async () => {
      vi.useFakeTimers()
      settings.clearClipboardSec = '0'
      await unlock()
      const r: CopyResult = await handlers.copy({ path: 'GitHub', field: 'password' })
      expect(r).toEqual({ ok: true, clearAfterSec: 0 })
      await vi.advanceTimersByTimeAsync(600_000)
      expect(byCmd('wl-copy').filter((p) => p.args.includes('--clear'))).toEqual([])
    })
  })

  describe('locking', () => {
    it('lock closes the session and forgets the entries', async () => {
      await unlock()
      await handlers.list({ query: '' })
      const s: Status = await handlers.lock()
      expect(s.state).toBe('locked')
      expect(cli().ended).toBe(true)
      expect((await handlers.list({ query: '' })).entries).toEqual([])
    })

    it('locks after the idle time with no calls', async () => {
      vi.useFakeTimers()
      settings.lockAfterMin = '5'
      await unlock()
      await vi.advanceTimersByTimeAsync(4 * 60_000)
      await handlers.list({ query: '' }) // activity resets the timer
      await vi.advanceTimersByTimeAsync(4 * 60_000)
      expect((await handlers.status()).state).toBe('unlocked')
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect((await handlers.status()).state).toBe('locked')
    })

    it('locks when the GNOME screen locks', async () => {
      await unlock()
      const [mon] = byCmd('gdbus')
      expect(mon.args).toEqual([
        'monitor',
        '--session',
        '--dest',
        'org.gnome.ScreenSaver',
        '--object-path',
        '/org/gnome/ScreenSaver',
      ])
      mon.print('/org/gnome/ScreenSaver: org.gnome.ScreenSaver.ActiveChanged (false,)\n')
      expect((await handlers.status()).state).toBe('unlocked')
      mon.print('/org/gnome/ScreenSaver: org.gnome.ScreenSaver.ActiveChanged (true,)\n')
      await flush()
      expect((await handlers.status()).state).toBe('locked')
      expect(mon.killed).toBe(true)
    })

    it('does not watch the screen lock when the setting is off', async () => {
      settings.lockOnScreenLock = false
      await unlock()
      expect(byCmd('gdbus')).toEqual([])
    })
  })

  describe('openUrl', () => {
    it('opens an http(s) URL of the entry', async () => {
      await unlock()
      expect(await handlers.openUrl({ path: 'GitHub' })).toBe(true)
      expect(core.shell.open).toHaveBeenCalledWith('https://github.com')
    })

    it('refuses anything else', async () => {
      await unlock()
      expect(await handlers.openUrl({ path: 'Work/Mail Şirket' })).toBe(false)
      expect(core.shell.open).not.toHaveBeenCalled()
    })
  })
})
