// cspell:words Şirket
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    window: { hide: vi.fn() },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { KeepassxcController } from '../controller.ts'
import { filterEntries, parseEntryList } from '../utils/entries.ts'
import type { CopyResult, ListResult, LockState, UnlockError } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const ENTRIES = parseEntryList('GitHub\nWork/\nWork/Mail Şirket\n')

let calls: Array<{ channel: string; payload: any }>
let lockState: LockState
let lockError: UnlockError | null
/** States `status` answers while unlocking, one per poll. */
let statusQueue: LockState[]
let copyReply: CopyResult
let toast: ReturnType<typeof vi.fn>

const status = () => ({ state: lockState, database: '/db.kdbx', error: lockError })
const list = (query: string): ListResult => {
  const unlocked = lockState === 'unlocked'
  return {
    ...status(),
    entries: unlocked ? filterEntries(ENTRIES, query) : [],
    total: unlocked ? ENTRIES.length : 0,
  }
}

const all = (c: KeepassxcController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: KeepassxcController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const channels = () => calls.map((c) => c.channel)

function setup(): KeepassxcController {
  const c = new KeepassxcController(() => {})
  c.connect()
  return c
}

describe('KeepassxcController', () => {
  let c: KeepassxcController

  beforeEach(() => {
    vi.useFakeTimers()
    calls = []
    lockState = 'unlocked'
    lockError = null
    statusQueue = []
    copyReply = { ok: true, clearAfterSec: 10 }
    toast = vi.fn()
    ;(window.core!.window!.hide as ReturnType<typeof vi.fn>).mockClear()
    ;(window as any).UI = { ...(window as any).UI, toast }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      switch (channel) {
        case 'list':
          return { success: true, data: list(payload?.query ?? '') }
        case 'unlock':
          if (lockState === 'locked') lockState = 'unlocking'
          return { success: true, data: status() }
        case 'status':
          if (lockState === 'unlocking' && statusQueue.length) lockState = statusQueue.shift()!
          return { success: true, data: status() }
        case 'lock':
          lockState = 'locked'
          return { success: true, data: status() }
        case 'details':
          return {
            success: true,
            data: { path: payload.path, username: 'alice', url: 'https://github.com' },
          }
        case 'copy':
          return { success: true, data: copyReply }
        default:
          return { success: true, data: true }
      }
    })
  })

  afterEach(() => {
    c?.disconnect()
    vi.useRealTimers()
  })

  describe('unlocked', () => {
    beforeEach(async () => {
      c = setup()
      await settle()
    })

    it('loads the entries with a refresh and starts on the omnibar', () => {
      expect(calls[0]).toEqual({ channel: 'list', payload: { query: '', refresh: true } })
      expect(c.rows.map((e) => e.path)).toEqual(['GitHub', 'Work/Mail Şirket'])
      expect(c.selected).toBeNull()
      expect(channels()).not.toContain('unlock')
    })

    it('↓ selects the first row and loads its username / URL', async () => {
      c.move(1)
      await settle()
      expect(c.selected?.path).toBe('GitHub')
      expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
      expect(calls.at(-1)).toEqual({ channel: 'details', payload: { path: 'GitHub' } })
      expect(c.state.details?.username).toBe('alice')
    })

    it('typing filters through the backend and gives the omnibar focus back', async () => {
      c.move(1)
      c.setQuery('şirket')
      await settle()
      expect(calls.at(-1)).toEqual({
        channel: 'list',
        payload: { query: 'şirket', refresh: false },
      })
      expect(c.rows.map((e) => e.path)).toEqual(['Work/Mail Şirket'])
      expect(c.selected).toBeNull()
    })

    it('Enter from the omnibar copies the first result’s password and hides the window', async () => {
      c.setQuery('git')
      await settle()
      const enter = action(c, 'kp-enter')
      expect(enter.label).toBe('Copy password')
      expect(enter.activeOn?.()).toBe(true)
      enter.handler!()
      await settle()
      expect(calls.at(-1)).toEqual({
        channel: 'copy',
        payload: { path: 'GitHub', field: 'password' },
      })
      expect(toast).toHaveBeenCalledWith('Password copied, clears in 10 s')
      expect(window.core!.window!.hide).toHaveBeenCalled()
    })

    it('Enter with an empty omnibar and no selection does nothing', () => {
      expect(action(c, 'kp-enter').activeOn?.()).toBe(false)
    })

    it('Shift+Enter copies the username, Ctrl+T the TOTP', async () => {
      c.move(1)
      await settle()
      copyReply = { ok: true, clearAfterSec: 0 }
      action(c, 'kp-username').handler!()
      await settle()
      expect(calls.at(-1)?.payload).toEqual({ path: 'GitHub', field: 'username' })
      expect(toast).toHaveBeenLastCalledWith('Username copied')
      copyReply = { ok: true, clearAfterSec: 10 }
      action(c, 'kp-totp').handler!()
      await settle()
      expect(calls.at(-1)?.payload).toEqual({ path: 'GitHub', field: 'totp' })
    })

    it('a failed copy shows an error toast and keeps the window', async () => {
      c.move(1)
      await settle()
      copyReply = { ok: false, reason: 'empty' }
      action(c, 'kp-totp').handler!()
      await settle()
      expect(toast).toHaveBeenLastCalledWith('This entry has no TOTP', { type: 'error' })
      expect(window.core!.window!.hide).not.toHaveBeenCalled()
    })

    it('Ctrl+L locks and empties the list', async () => {
      action(c, 'kp-lock').handler!()
      await settle()
      expect(channels()).toContain('lock')
      expect(c.lockState).toBe('locked')
      expect(c.rows).toEqual([])
    })

    it('Ctrl+O opens the URL of the selected entry', async () => {
      c.move(1)
      await settle()
      action(c, 'kp-open').handler!()
      await settle()
      expect(calls.at(-1)).toEqual({ channel: 'openUrl', payload: { path: 'GitHub' } })
    })
  })

  describe('locked', () => {
    it('opening the tool asks for the master password and polls until unlocked', async () => {
      lockState = 'locked'
      statusQueue = ['unlocking', 'unlocked']
      c = setup()
      await settle()
      expect(channels()).toEqual(['list', 'unlock'])
      expect(c.lockState).toBe('unlocking')
      await vi.advanceTimersByTimeAsync(500)
      expect(c.lockState).toBe('unlocking')
      await vi.advanceTimersByTimeAsync(500)
      expect(c.lockState).toBe('unlocked')
      expect(calls.at(-1)).toEqual({ channel: 'list', payload: { query: '', refresh: true } })
      expect(c.rows.length).toBe(2)
      const polls = channels().filter((x) => x === 'status').length
      await vi.advanceTimersByTimeAsync(5000)
      expect(channels().filter((x) => x === 'status').length).toBe(polls)
    })

    it('a cancelled dialog shows the error and Enter asks again', async () => {
      lockState = 'locked'
      statusQueue = ['locked']
      c = setup()
      await settle()
      lockError = 'cancelled'
      await vi.advanceTimersByTimeAsync(500)
      expect(c.lockState).toBe('locked')
      expect(c.errorText).toBe('Unlock cancelled.')
      const enter = action(c, 'kp-enter')
      expect(enter.label).toBe('Unlock')
      expect(enter.activeOn?.()).toBe(true)
      enter.handler!()
      await settle()
      expect(channels().filter((x) => x === 'unlock')).toHaveLength(2)
    })

    it('does not open the dialog when the database is not configured', async () => {
      lockState = 'locked'
      lockError = 'noDatabase'
      c = setup()
      await settle()
      expect(channels()).toEqual(['list'])
      expect(c.errorText).toMatch(/No database found/)
    })

    it('copy actions are inactive while locked', async () => {
      lockState = 'locked'
      lockError = 'noDatabase'
      c = setup()
      await settle()
      for (const id of ['kp-username', 'kp-totp', 'kp-open', 'kp-lock']) {
        expect(action(c, id).activeOn?.()).toBe(false)
      }
    })

    it('Ctrl+L cancels a pending unlock', async () => {
      lockState = 'locked'
      c = setup()
      await settle()
      expect(c.lockState).toBe('unlocking')
      const lock = action(c, 'kp-lock')
      expect(lock.activeOn?.()).toBe(true)
      lock.handler!()
      await settle()
      expect(c.lockState).toBe('locked')
    })

    it('stops polling when the tool closes', async () => {
      lockState = 'locked'
      c = setup()
      await settle()
      c.disconnect()
      const before = calls.length
      await vi.advanceTimersByTimeAsync(5000)
      expect(calls.length).toBe(before)
    })
  })
})
