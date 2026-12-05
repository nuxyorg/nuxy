// cspell:words Şirket
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SpawnHandle } from '@nuxyorg/core'
import { CliSession, UNLOCK_SCRIPT } from '../utils/cli-session.ts'

/** A fake `sh` running the unlock script: records stdin, lets the test print and exit. */
function fakeProcess() {
  let onData: (chunk: string) => void = () => {}
  let onClose: (code: number | null) => void = () => {}
  const written: string[] = []
  const handle: SpawnHandle = {
    onData: (h) => (onData = h),
    onClose: (h) => (onClose = h),
    kill: vi.fn(),
    write: vi.fn((t: string) => void written.push(t)),
    end: vi.fn(),
  }
  return {
    handle,
    written,
    print: (s: string) => onData(s),
    exit: (code: number | null) => onClose(code),
  }
}

describe('CliSession', () => {
  let proc: ReturnType<typeof fakeProcess>
  let spawn: ReturnType<typeof vi.fn>
  let session: CliSession

  beforeEach(() => {
    vi.useFakeTimers()
    proc = fakeProcess()
    spawn = vi.fn(() => proc.handle)
    session = new CliSession(spawn, { timeoutMs: 1000 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('unlock', () => {
    it('runs the unlock script with the database and dialog texts, stdin piped', () => {
      void session.unlock('/home/u/Documents/keepass/my db.kdbx', 'Title')
      expect(spawn).toHaveBeenCalledWith(
        'sh',
        ['-c', UNLOCK_SCRIPT, 'nuxy-keepassxc', '/home/u/Documents/keepass/my db.kdbx', 'Title'],
        { stdin: true }
      )
      expect(session.state).toBe('unlocking')
    })

    it('never writes the master password: the dialog pipes it to the cli itself', () => {
      expect(UNLOCK_SCRIPT).toContain('zenity --password')
      expect(UNLOCK_SCRIPT).toContain('keepassxc-cli open')
      expect(UNLOCK_SCRIPT).not.toMatch(/keepassxc-cli open[^\n]*2>&1/)
    })

    it('is unlocked once the first prompt arrives', async () => {
      const p = session.unlock('/x/my db.kdbx', 'T')
      proc.print('my db.k')
      proc.print('dbx> ')
      await expect(p).resolves.toEqual({ ok: true })
      expect(session.state).toBe('unlocked')
    })

    it('learns the prompt from the database name, not the file name', async () => {
      // A database with a name (KeePassXC's wizard sets one) prompts with it.
      const p = session.unlock('/x/vault.kdbx', 'T')
      proc.print('Pass')
      proc.print('words> ')
      await expect(p).resolves.toEqual({ ok: true })
      const r = session.run(['ls'])
      proc.print('ls\nGitHub\nPasswords> ')
      await expect(r).resolves.toBe('GitHub\n')
    })

    it.each([
      [75, 'cancelled'],
      [127, 'missing'],
      [1, 'failed'],
      [null, 'failed'],
    ])('exit %s before the prompt → %s, locked again', async (code, reason) => {
      const p = session.unlock('/x/a.kdbx', 'T')
      proc.exit(code)
      await expect(p).resolves.toEqual({ ok: false, reason })
      expect(session.state).toBe('locked')
    })

    it('a second unlock while unlocking or unlocked spawns nothing', async () => {
      void session.unlock('/x/a.kdbx', 'T')
      void session.unlock('/x/a.kdbx', 'T')
      expect(spawn).toHaveBeenCalledTimes(1)
    })
  })

  describe('run', () => {
    beforeEach(async () => {
      const p = session.unlock('/x/a.kdbx', 'T')
      proc.print('a.kdbx> ')
      await p
    })

    it('writes one line and returns the output without echo and prompt', async () => {
      const p = session.run(['ls', '-R', '-f'])
      expect(proc.written).toEqual(['ls -R -f\n'])
      proc.print('ls -R -f\n')
      proc.print('GitHub\nWork/\n')
      proc.print('a.kdbx> ')
      await expect(p).resolves.toBe('GitHub\nWork/\n')
    })

    it('quotes arguments that are not plain flags', async () => {
      const p = session.run(['show', '-a', 'UserName', { arg: 'Work/Mail Şirket' }])
      expect(proc.written).toEqual(['show -a UserName "Work/Mail Şirket"\n'])
      proc.print('show -a UserName "Work/Mail Şirket"\nbob\na.kdbx> ')
      await expect(p).resolves.toBe('bob\n')
    })

    it('an empty answer (errors go to stderr, which is dropped) is ""', async () => {
      const p = session.run(['show', { arg: 'nope' }])
      proc.print('show "nope"\na.kdbx> ')
      await expect(p).resolves.toBe('')
    })

    it('works without an echo line too', async () => {
      const p = session.run(['ls'])
      proc.print('GitHub\na.kdbx> ')
      await expect(p).resolves.toBe('GitHub\n')
    })

    it('queues commands: the second is written after the first answered', async () => {
      const a = session.run(['ls'])
      const b = session.run(['search', { arg: 'git' }])
      expect(proc.written).toEqual(['ls\n'])
      proc.print('ls\nGitHub\na.kdbx> ')
      await expect(a).resolves.toBe('GitHub\n')
      expect(proc.written).toEqual(['ls\n', 'search "git"\n'])
      proc.print('search "git"\n/GitHub\na.kdbx> ')
      await expect(b).resolves.toBe('/GitHub\n')
    })

    it('a timeout locks the session and rejects queued commands', async () => {
      const a = session.run(['ls'])
      const b = session.run(['ls'])
      vi.advanceTimersByTime(1001)
      await expect(a).rejects.toThrow(/timed out/)
      await expect(b).rejects.toThrow()
      expect(proc.handle.end).toHaveBeenCalled()
      expect(session.state).toBe('locked')
    })

    it('rejects when the cli exits mid-command', async () => {
      const a = session.run(['ls'])
      proc.exit(0)
      await expect(a).rejects.toThrow()
      expect(session.state).toBe('locked')
    })

    it('rejects at once while locked', async () => {
      session.lock()
      await expect(session.run(['ls'])).rejects.toThrow(/locked/)
    })
  })

  describe('lock', () => {
    it('closes stdin (cat ends, the cli reads EOF) and kills after a grace period', async () => {
      const p = session.unlock('/x/a.kdbx', 'T')
      proc.print('a.kdbx> ')
      await p
      const onLock = vi.fn()
      session.onLock(onLock)
      session.lock()
      expect(proc.handle.end).toHaveBeenCalled()
      expect(session.state).toBe('locked')
      expect(onLock).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(2000)
      expect(proc.handle.kill).toHaveBeenCalled()
    })

    it('does not kill a process that already exited', async () => {
      const p = session.unlock('/x/a.kdbx', 'T')
      proc.print('a.kdbx> ')
      await p
      session.lock()
      proc.exit(0)
      vi.advanceTimersByTime(2000)
      expect(proc.handle.kill).not.toHaveBeenCalled()
    })

    it('a cli that exits on its own reports a lock', async () => {
      const p = session.unlock('/x/a.kdbx', 'T')
      proc.print('a.kdbx> ')
      await p
      const onLock = vi.fn()
      session.onLock(onLock)
      proc.exit(0)
      expect(onLock).toHaveBeenCalledTimes(1)
      expect(session.state).toBe('locked')
    })
  })
})
