import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'

const DatabaseSyncMock = vi.hoisted(() => vi.fn().mockImplementation(() => ({ closed: false })))
vi.mock('node:sqlite', () => ({ DatabaseSync: DatabaseSyncMock }))

import { createCoreProxy } from './core-proxy.ts'
import type { WorkerLogger } from './worker-log.ts'

function makeLogger(): WorkerLogger {
  return {
    silly: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
  } as unknown as WorkerLogger
}

describe('createCoreProxy', () => {
  let callHost: ReturnType<typeof vi.fn>
  let logger: WorkerLogger
  let registerIpcHandler: ReturnType<typeof vi.fn>
  let onRegistryEntry: ReturnType<typeof vi.fn>

  beforeEach(() => {
    callHost = vi.fn().mockResolvedValue(undefined)
    logger = makeLogger()
    registerIpcHandler = vi.fn()
    onRegistryEntry = vi.fn()
    DatabaseSyncMock.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function build(permissions: string[] = []) {
    return createCoreProxy(
      callHost,
      logger,
      registerIpcHandler,
      'com.nuxy.test',
      permissions,
      undefined,
      onRegistryEntry
    )
  }

  describe('permission gating', () => {
    it('throws for clipboard APIs without the "clipboard" permission', () => {
      const { core } = build([])
      expect(() => core.clipboard.readText()).toThrow(/Permission Denied/)
      expect(() => core.clipboard.readText()).toThrow(/com.nuxy.test/)
    })

    it('allows clipboard APIs with the "clipboard" permission and delegates to callHost', async () => {
      const { core } = build(['clipboard'])
      await core.clipboard.readText()
      expect(callHost).toHaveBeenCalledWith('clipboard:readText')
    })

    it('fs.readMany needs the "fs" permission and never calls the host', async () => {
      expect(() => build([]).core.fs.readMany(['/proc/self/stat'])).toThrow(/Permission Denied/)
      const { core } = build(['fs'])
      const [entry] = await core.fs.readMany(['/nonexistent/nuxy-read-many'])
      expect(entry).toEqual({ path: '/nonexistent/nuxy-read-many', content: null, error: 'ENOENT' })
      expect(callHost).not.toHaveBeenCalled()
    })

    it('imageSignature needs the "clipboard" permission and calls its host channel', async () => {
      expect(() => build([]).core.clipboard.imageSignature()).toThrow(/Permission Denied/)
      const { core } = build(['clipboard'])
      await core.clipboard.imageSignature()
      expect(callHost).toHaveBeenCalledWith('clipboard:imageSignature')
    })

    it('readFiles needs the "clipboard" permission and calls its host channel', async () => {
      expect(() => build([]).core.clipboard.readFiles()).toThrow(/Permission Denied/)
      const { core } = build(['clipboard'])
      await core.clipboard.readFiles()
      expect(callHost).toHaveBeenCalledWith('clipboard:readFiles')
    })

    it('throws for db.open without the "db" permission', () => {
      const { core } = build([])
      expect(() => core.db.open('mydb')).toThrow(/Permission Denied/)
    })

    it('opens a DatabaseSync handle with the "db" permission', () => {
      vi.spyOn(fs, 'mkdirSync').mockReturnValue(undefined)
      const { core } = build(['db'])
      const handle = core.db.open('mydb')
      expect(DatabaseSyncMock).toHaveBeenCalledTimes(1)
      expect(DatabaseSyncMock.mock.calls[0][0]).toMatch(/mydb\.db$/)
      expect(handle).toBeTruthy()
    })

    it('throws for db.path without the "db" permission', () => {
      const { core } = build([])
      expect(() => core.db.path('mydb')).toThrow(/Permission Denied/)
    })

    it('db.path returns the same file db.open uses', () => {
      vi.spyOn(fs, 'mkdirSync').mockReturnValue(undefined)
      const { core } = build(['db'])
      core.db.open('mydb')
      const opened = DatabaseSyncMock.mock.calls[0][0] as string
      expect(core.db.path('mydb')).toBe(opened)
      expect(opened).toMatch(/com\.nuxy\.test[\\/]mydb\.db$/)
    })

    it('throws for media APIs without the "media" permission', () => {
      const { core } = build([])
      expect(() => core.media.getNowPlaying()).toThrow(/Permission Denied/)
      expect(() => core.media.control('next')).toThrow(/Permission Denied/)
      expect(() => core.media.getArtwork()).toThrow(/Permission Denied/)
      expect(() => core.media.listPlayers()).toThrow(/Permission Denied/)
    })

    it('media.control delegates to the host with the command and source', async () => {
      callHost.mockResolvedValueOnce(true)
      const { core } = build(['media'])
      await expect(core.media.control('playPause', { source: 'lyra' })).resolves.toBe(true)
      expect(callHost).toHaveBeenCalledWith('media:control', {
        command: 'playPause',
        source: 'lyra',
      })
      await core.media.control('next')
      expect(callHost).toHaveBeenLastCalledWith('media:control', { command: 'next' })
    })

    it('media.getArtwork delegates to the host', async () => {
      callHost.mockResolvedValueOnce('data:image/png;base64,QQ==')
      const { core } = build(['media'])
      await expect(core.media.getArtwork({ source: 'lyra' })).resolves.toMatch(/^data:/)
      expect(callHost).toHaveBeenCalledWith('media:getArtwork', { source: 'lyra' })
      await core.media.getArtwork()
      expect(callHost).toHaveBeenLastCalledWith('media:getArtwork', {})
    })

    it('media.listPlayers delegates to the host', async () => {
      callHost.mockResolvedValueOnce([])
      const { core } = build(['media'])
      await expect(core.media.listPlayers()).resolves.toEqual([])
      expect(callHost).toHaveBeenCalledWith('media:listPlayers')
    })

    it('throws for storage APIs without the "storage" permission', () => {
      const { core } = build([])
      expect(() => core.storage.read('file')).toThrow(/Permission Denied/)
    })

    it('allows storage APIs with the "storage" permission', async () => {
      const { core } = build(['storage'])
      await core.storage.read('file')
      expect(callHost).toHaveBeenCalledWith('storage:read', 'file')
    })
  })

  describe('ipc', () => {
    it('registers a handler and tracks the channel for the sync payload', () => {
      const { core, getSyncPayload } = build()
      const handler = vi.fn()
      core.ipc.handle('com.nuxy.test:doThing', handler)

      expect(registerIpcHandler).toHaveBeenCalledWith('com.nuxy.test:doThing', handler)
      expect(getSyncPayload().ipcChannels).toEqual(['com.nuxy.test:doThing'])
      expect(getSyncPayload().privateIpcChannels).toEqual(['com.nuxy.test:doThing'])
      expect(getSyncPayload().publicIpcChannels).toEqual([])
    })

    it('registers a public handler when expose: "public" is passed', () => {
      const { core, getSyncPayload } = build()
      const handler = vi.fn()
      core.ipc.handle('getStatus', handler, { expose: 'public' })

      expect(registerIpcHandler).toHaveBeenCalledWith('getStatus', handler)
      expect(getSyncPayload().publicIpcChannels).toEqual(['getStatus'])
      expect(getSyncPayload().privateIpcChannels).toEqual([])
      expect(getSyncPayload().ipcChannels).toEqual(['getStatus'])
    })

    it('defaults to private when no options are passed', () => {
      const { core, getSyncPayload } = build()
      core.ipc.handle('list', vi.fn())

      expect(getSyncPayload().privateIpcChannels).toEqual(['list'])
      expect(getSyncPayload().publicIpcChannels).toEqual([])
    })

    it('broadcast forwards to callHost without awaiting', () => {
      const { core } = build()
      core.ipc.broadcast('channel', { a: 1 })
      expect(callHost).toHaveBeenCalledWith('ipc:broadcast', { channel: 'channel', data: { a: 1 } })
    })
  })

  describe('registry', () => {
    it('tracks registerTool entries and notifies onRegistryEntry', () => {
      const { core, getSyncPayload } = build()
      core.registry.registerTool({ name: 'mytool', displayName: 'My Tool' } as never)

      expect(onRegistryEntry).toHaveBeenCalledWith({
        kind: 'tool',
        name: 'mytool',
        displayName: 'My Tool',
      })
      expect(getSyncPayload().displayName).toBe('My Tool')
      expect(getSyncPayload().registeredEntries).toEqual([
        { kind: 'tool', name: 'mytool', displayName: 'My Tool' },
      ])
    })

    it('tracks registerProvider entries', () => {
      const { core } = build()
      core.registry.registerProvider({ name: 'myprovider' } as never)
      expect(onRegistryEntry).toHaveBeenCalledWith({ kind: 'provider', name: 'myprovider' })
    })

    it('tracks registerOrchestrator entries', () => {
      const { core } = build()
      core.registry.registerOrchestrator({} as never)
      expect(onRegistryEntry).toHaveBeenCalledWith({ kind: 'orchestrator' })
    })

    it('registerTheme and registerIconPack forward to callHost', () => {
      const { core } = build()
      core.registry.registerTheme({ name: 'ocean' } as never)
      core.registry.registerIconPack({ name: 'lucide' } as never)
      expect(callHost).toHaveBeenCalledWith('theme:register', { name: 'ocean' })
      expect(callHost).toHaveBeenCalledWith('iconpack:register', { name: 'lucide' })
    })

    it('getSyncPayload omits registeredEntries when nothing was registered', () => {
      const { getSyncPayload } = build()
      expect(getSyncPayload().registeredEntries).toBeUndefined()
    })
  })

  describe('i18n.t', () => {
    it('returns the key itself when no translation is loaded', () => {
      const { core } = build()
      expect(core.i18n.t('greeting')).toBe('greeting')
    })

    it('defaults to locale "en" and dir "ltr" before initI18n runs', () => {
      const { core } = build()
      expect(core.i18n.locale).toBe('en')
      expect(core.i18n.dir).toBe('ltr')
    })
  })

  describe('config.get', () => {
    it('unwraps the .data field from the broker response', async () => {
      callHost.mockResolvedValue({ success: true, data: { theme: 'dark' } })
      const { core } = build()
      const result = await core.config.get()
      expect(callHost).toHaveBeenCalledWith('broker:invoke', {
        targetId: 'kernel',
        channel: 'getConfig',
      })
      expect(result).toEqual({ theme: 'dark' })
    })
  })

  describe('extensions.invoke', () => {
    it('forwards to callHost with target/channel/payload', async () => {
      const { core } = build()
      await core.extensions.invoke('com.nuxy.other', 'doThing', { a: 1 })
      expect(callHost).toHaveBeenCalledWith('broker:invoke', {
        targetId: 'com.nuxy.other',
        channel: 'doThing',
        payload: { a: 1 },
      })
    })
  })

  describe('notifications', () => {
    it('throws without the "notifications" permission', () => {
      const { core } = build([])
      expect(() => core.notifications.show({ title: 'x' })).toThrow(/Permission Denied/)
      expect(() => core.notifications.close('n1')).toThrow(/Permission Denied/)
      expect(() => core.notifications.onAction(() => {})).toThrow(/Permission Denied/)
    })

    it('show delegates to the notifications:show host channel', async () => {
      callHost.mockResolvedValueOnce({ id: 'n1' })
      const { core } = build(['notifications'])
      const opts = { title: 'Tea', body: 'ready', actions: [{ id: 'snooze', label: 'Snooze' }] }
      await expect(core.notifications.show(opts)).resolves.toEqual({ id: 'n1' })
      expect(callHost).toHaveBeenCalledWith('notifications:show', opts)
    })

    it('close delegates to the notifications:close host channel', async () => {
      const { core } = build(['notifications'])
      await core.notifications.close('n1')
      expect(callHost).toHaveBeenCalledWith('notifications:close', { id: 'n1' })
    })

    it('dispatchNotificationEvent fans out to onAction listeners until unsubscribed', () => {
      const proxy = build(['notifications'])
      const a = vi.fn()
      const b = vi.fn()
      const offA = proxy.core.notifications.onAction(a)
      proxy.core.notifications.onAction(b)

      proxy.dispatchNotificationEvent({ id: 'n1', action: 'snooze' })
      expect(a).toHaveBeenCalledWith({ id: 'n1', action: 'snooze' })
      expect(b).toHaveBeenCalledWith({ id: 'n1', action: 'snooze' })

      offA()
      proxy.dispatchNotificationEvent({ id: 'n2', clicked: true })
      expect(a).toHaveBeenCalledTimes(1)
      expect(b).toHaveBeenCalledTimes(2)
    })

    it('a throwing listener does not prevent others from running', () => {
      const proxy = build(['notifications'])
      const ok = vi.fn()
      proxy.core.notifications.onAction(() => {
        throw new Error('boom')
      })
      proxy.core.notifications.onAction(ok)
      proxy.dispatchNotificationEvent({ id: 'n1', clicked: true })
      expect(ok).toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalled()
    })
  })

  describe('deeplinks', () => {
    it('onBackground needs no permission and receives dispatched payloads until unsubscribed', () => {
      const proxy = build([])
      const a = vi.fn()
      const off = proxy.core.deeplinks.onBackground(a)
      const payload = {
        extensionId: 'com.nuxy.test',
        path: 'media',
        query: { d: 'x' },
        source: 'external' as const,
      }
      proxy.dispatchDeeplinkEvent(payload)
      expect(a).toHaveBeenCalledWith(payload)
      off()
      proxy.dispatchDeeplinkEvent(payload)
      expect(a).toHaveBeenCalledTimes(1)
    })

    it('a throwing background listener is logged without the query', () => {
      const proxy = build([])
      const ok = vi.fn()
      proxy.core.deeplinks.onBackground(() => {
        throw new Error('boom')
      })
      proxy.core.deeplinks.onBackground(ok)
      proxy.dispatchDeeplinkEvent({
        extensionId: 'com.nuxy.test',
        path: 'media',
        query: { d: 'secret' },
        source: 'external',
      })
      expect(ok).toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalled()
      expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('secret')
    })
  })

  describe('elevate', () => {
    it('run / status need "elevate"; start / stop need "elevate.session"', () => {
      const none = build([]).core
      expect(() => none.elevate.run({ cmd: 'id', args: [] })).toThrow(/Permission Denied/)
      expect(() => none.elevate.status()).toThrow(/Permission Denied/)
      const user = build(['elevate']).core
      expect(() => user.elevate.start(5)).toThrow(/Permission Denied/)
      expect(() => user.elevate.stop()).toThrow(/Permission Denied/)
    })

    it('delegates to the elevate host channels', async () => {
      const { core } = build(['elevate', 'elevate.session'])
      await core.elevate.run({ cmd: 'kill', args: ['42'], timeoutSecs: 5 })
      expect(callHost).toHaveBeenCalledWith('elevate:run', {
        cmd: 'kill',
        args: ['42'],
        timeoutSecs: 5,
      })
      await core.elevate.status()
      expect(callHost).toHaveBeenLastCalledWith('elevate:status', undefined)
      await core.elevate.start(15)
      expect(callHost).toHaveBeenLastCalledWith('elevate:start', { minutes: 15 })
      await core.elevate.stop()
      expect(callHost).toHaveBeenLastCalledWith('elevate:stop', undefined)
    })
  })

  describe('island', () => {
    it('throws without the "island" permission', () => {
      const { core } = build([])
      expect(() => core.island.show({ title: 'x' })).toThrow(/Permission Denied/)
      expect(() => core.island.dismiss('i1')).toThrow(/Permission Denied/)
      expect(() => core.island.setStatus(null)).toThrow(/Permission Denied/)
      expect(() => core.island.onAction(() => {})).toThrow(/Permission Denied/)
      expect(() => core.island.setLive(null)).toThrow(/Permission Denied/)
    })

    it('setLive delegates to the island host channel', async () => {
      callHost.mockResolvedValueOnce({ available: true })
      const { core } = build(['island'])
      await expect(core.island.setLive({ text: 'La' })).resolves.toEqual({ available: true })
      expect(callHost).toHaveBeenCalledWith('island:setLive', { text: 'La' })
      await core.island.setLive(null)
      expect(callHost).toHaveBeenLastCalledWith('island:setLive', null)
    })

    it('show / dismiss delegate to the island host channels', async () => {
      callHost.mockResolvedValueOnce({ id: 'i1', available: true })
      const { core } = build(['island'])
      const opts = { title: 'Tea', priority: 'high' as const }
      await expect(core.island.show(opts)).resolves.toEqual({ id: 'i1', available: true })
      expect(callHost).toHaveBeenCalledWith('island:show', opts)
      await core.island.dismiss('i1')
      expect(callHost).toHaveBeenCalledWith('island:dismiss', { id: 'i1' })
      await core.island.setStatus({ title: 'Next' })
      expect(callHost).toHaveBeenCalledWith('island:setStatus', { title: 'Next' })
      await core.island.setStatus(null)
      expect(callHost).toHaveBeenLastCalledWith('island:setStatus', null)
    })

    it('dispatchIslandEvent fans out to onAction listeners until unsubscribed', () => {
      const proxy = build(['island'])
      const a = vi.fn()
      const off = proxy.core.island.onAction(a)
      proxy.dispatchIslandEvent({ id: 'i1', action: 'snooze' })
      expect(a).toHaveBeenCalledWith({ id: 'i1', action: 'snooze' })
      off()
      proxy.dispatchIslandEvent({ id: 'i1', clicked: true })
      expect(a).toHaveBeenCalledTimes(1)
    })
  })
})
