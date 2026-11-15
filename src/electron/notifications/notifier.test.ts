// cspell:words gdbus
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'

const h = vi.hoisted(() => {
  const children: any[] = []
  const electronNotifications: any[] = []
  return { children, electronNotifications }
})

vi.mock('child_process', async () => {
  const { EventEmitter } = await import('events')
  const spawn = vi.fn(() => {
    const child: any = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stdout.setEncoding = vi.fn()
    child.kill = vi.fn()
    h.children.push(child)
    return child
  })
  const execFile = vi.fn()
  return { spawn, execFile, default: { spawn, execFile } }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('events')
  class Notification extends EventEmitter {
    static isSupported = vi.fn(() => true)
    show = vi.fn()
    close = vi.fn()
    constructor(public opts: unknown) {
      super()
      h.electronNotifications.push(this)
    }
  }
  return { Notification }
})
vi.mock('../sound/play.js', () => ({
  playThemeSound: vi.fn(),
  isSoundName: (n: unknown) => typeof n === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(n),
  resolveSoundFile: (n: string, extId?: string) =>
    n === 'glass-bell'
      ? '/usr/share/sounds/gnome/default/alarms/glass-bell.oga'
      : n === 'kalimba' && extId
        ? `/ext/${extId}/sounds/kalimba.oga`
        : null,
}))

vi.mock('../spawn/active-workers.js', () => ({ activeWorkers: new Map() }))
vi.mock('../deeplink/dispatch.js', () => ({ handleDeeplinkUrl: vi.fn(() => ({ ok: true })) }))
vi.mock('@nuxyorg/core', () => ({
  NOTIFICATION_EVENT_TYPE: 'notification:event',
  kernelLogger: {
    child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), silly: vi.fn() }),
  },
}))

import { spawn, execFile } from 'child_process'
import {
  validateNotificationOptions,
  openToolUrl,
  showNotification,
  closeNotification,
  __resetNotificationsForTests,
} from './notifier.js'
import { activeWorkers } from '../spawn/active-workers.js'
import { handleDeeplinkUrl } from '../deeplink/dispatch.js'
import { playThemeSound } from '../sound/play.js'

const EXT = 'com.nuxy.reminders'
const worker = { postMessage: vi.fn() }

function emitStdout(child: EventEmitter & { stdout: EventEmitter }, text: string) {
  child.stdout.emit('data', text)
}

beforeEach(() => {
  vi.clearAllMocks()
  h.children.length = 0
  h.electronNotifications.length = 0
  activeWorkers.clear()
  activeWorkers.set(EXT, worker as any)
  __resetNotificationsForTests(true)
})

describe('validateNotificationOptions', () => {
  it('rejects missing title, bad urgency, bad actions', () => {
    expect(validateNotificationOptions(null)).toMatch(/object/)
    expect(validateNotificationOptions({ title: '  ' })).toMatch(/title/)
    expect(validateNotificationOptions({ title: 'x', urgency: 'loud' })).toMatch(/urgency/)
    expect(
      validateNotificationOptions({ title: 'x', actions: [{ id: 'default', label: 'x' }] })
    ).toMatch(/action/)
    expect(
      validateNotificationOptions({ title: 'x', actions: [{ id: 'a=b', label: 'x' }] })
    ).toMatch(/action/)
    expect(
      validateNotificationOptions({
        title: 'x',
        actions: [1, 2, 3, 4].map((i) => ({ id: `a${i}`, label: 'x' })),
      })
    ).toMatch(/at most 3/)
    expect(validateNotificationOptions({ title: 'x', openTool: 3 })).toMatch(/openTool/)
  })

  it('normalizes defaults', () => {
    expect(validateNotificationOptions({ title: 'Tea' })).toEqual({
      title: 'Tea',
      body: undefined,
      urgency: undefined,
      icon: undefined,
      tag: undefined,
      actions: [],
      openTool: true,
    })
  })
})

describe('validateNotificationOptions sound', () => {
  it('accepts a freedesktop sound name and rejects anything else', () => {
    expect(validateNotificationOptions({ title: 'Tea', sound: 'bell' })).toMatchObject({
      sound: 'bell',
    })
    expect(validateNotificationOptions({ title: 'Tea', sound: '-x' })).toMatch(/sound/)
  })
})

describe('openToolUrl', () => {
  it('maps openTool to a nuxy:// deeplink', () => {
    expect(openToolUrl(EXT, true)).toBe(`nuxy://${EXT}`)
    expect(openToolUrl(EXT, false)).toBeNull()
    expect(openToolUrl(EXT, '/reminder/42')).toBe(`nuxy://${EXT}/reminder/42`)
    expect(openToolUrl(EXT, '')).toBe(`nuxy://${EXT}`)
  })
})

describe('notify-send backend', () => {
  it('spawns notify-send with argv (no shell), default + custom actions', () => {
    showNotification(EXT, {
      title: '-Tea',
      body: 'ready',
      urgency: 'critical',
      icon: 'alarm',
      actions: [{ id: 'snooze', label: 'Snooze 10 min' }],
      openTool: true,
    })
    expect(spawn).toHaveBeenCalledWith(
      'notify-send',
      [
        '--app-name=Nuxy',
        '--print-id',
        '--urgency=critical',
        '--icon=alarm',
        '--action=default=Open',
        '--action=snooze=Snooze 10 min',
        '--',
        '-Tea',
        'ready',
      ],
      expect.objectContaining({ stdio: ['ignore', 'pipe', 'ignore'] })
    )
  })

  it('passes a sound as the sound-name hint so the notification server plays it', () => {
    showNotification(EXT, { title: 'Tea', sound: 'alarm-clock-elapsed', openTool: true })
    const args = vi.mocked(spawn).mock.calls[0][1] as string[]
    expect(args).toContain('--hint=string:sound-name:alarm-clock-elapsed')
    expect(args.indexOf('--hint=string:sound-name:alarm-clock-elapsed')).toBeLessThan(
      args.indexOf('--')
    )
  })

  it('passes a GNOME alarm sound as the sound-file hint', () => {
    showNotification(EXT, { title: 'Tea', sound: 'glass-bell', openTool: true })
    const args = vi.mocked(spawn).mock.calls[0][1] as string[]
    expect(args).toContain(
      '--hint=string:sound-file:/usr/share/sounds/gnome/default/alarms/glass-bell.oga'
    )
    expect(args.some((a) => a.includes('sound-name'))).toBe(false)
  })

  it("resolves the sound against the calling extension's own sounds", () => {
    showNotification(EXT, { title: 'Tea', sound: 'kalimba', openTool: true })
    const args = vi.mocked(spawn).mock.calls[0][1] as string[]
    expect(args).toContain(`--hint=string:sound-file:/ext/${EXT}/sounds/kalimba.oga`)
  })

  it('body click opens the tool via deeplink and notifies the worker', () => {
    const { id } = showNotification(EXT, { title: 'Tea', openTool: true, tag: 't1' })
    emitStdout(h.children[0], '17\n')
    emitStdout(h.children[0], 'default\n')
    expect(handleDeeplinkUrl).toHaveBeenCalledWith(`nuxy://${EXT}`, 'internal')
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'event',
      type: 'notification:event',
      event: { id, tag: 't1', clicked: true },
    })
  })

  it('openTool:false reports the click without opening the tool', () => {
    const { id } = showNotification(EXT, { title: 'Tea', openTool: false })
    emitStdout(h.children[0], '17\ndefault\n')
    expect(handleDeeplinkUrl).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: { id, clicked: true } })
    )
  })

  it('action press is reported without opening the tool; unknown lines are ignored', () => {
    const { id } = showNotification(EXT, {
      title: 'Tea',
      actions: [{ id: 'snooze', label: 'Snooze' }],
    })
    emitStdout(h.children[0], '5\nWait timeout expired\n')
    expect(worker.postMessage).not.toHaveBeenCalled()
    emitStdout(h.children[0], 'snooze\n')
    expect(handleDeeplinkUrl).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: { id, action: 'snooze' } })
    )
  })

  it('same tag replaces the previous notification in place', () => {
    showNotification(EXT, { title: 'A', tag: 'x' })
    emitStdout(h.children[0], '42\n')
    showNotification(EXT, { title: 'B', tag: 'x' })
    const args = vi.mocked(spawn).mock.calls[1][1] as string[]
    expect(args).toContain('--replace-id=42')
    expect(h.children[0].kill).toHaveBeenCalledWith('SIGKILL')
  })

  it('close() asks the server to close it and ignores foreign extensions', () => {
    const { id } = showNotification(EXT, { title: 'A' })
    emitStdout(h.children[0], '9\n')
    closeNotification('com.other', id)
    expect(execFile).not.toHaveBeenCalled()
    closeNotification(EXT, id)
    expect(execFile).toHaveBeenCalledWith(
      'gdbus',
      expect.arrayContaining(['org.freedesktop.Notifications.CloseNotification', '9']),
      expect.any(Function)
    )
    expect(h.children[0].kill).toHaveBeenCalledWith('SIGKILL')
  })

  it('falls back to Electron when notify-send is missing', () => {
    showNotification(EXT, { title: 'A' })
    h.children[0].emit('error', Object.assign(new Error('nope'), { code: 'ENOENT' }))
    expect(h.electronNotifications).toHaveLength(1)
    expect(h.electronNotifications[0].show).toHaveBeenCalled()
    showNotification(EXT, { title: 'B' })
    expect(spawn).toHaveBeenCalledTimes(1)
  })
})

describe('Electron backend', () => {
  beforeEach(() => __resetNotificationsForTests(false))

  it('plays the sound itself on the Electron fallback', () => {
    __resetNotificationsForTests(false)
    showNotification(EXT, { title: 'Tea', sound: 'bell', openTool: true })
    expect(playThemeSound).toHaveBeenCalledWith('bell', EXT)
  })

  it('maps click and action events', () => {
    const { id } = showNotification(EXT, {
      title: 'Tea',
      actions: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    })
    const n = h.electronNotifications[0]
    expect(n.opts).toMatchObject({
      title: 'Tea',
      actions: [
        { type: 'button', text: 'A' },
        { type: 'button', text: 'B' },
      ],
    })
    n.emit('action', {}, 1)
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: { id, action: 'b' } })
    )

    const second = showNotification(EXT, { title: 'Two' })
    h.electronNotifications[1].emit('click')
    expect(handleDeeplinkUrl).toHaveBeenCalledWith(`nuxy://${EXT}`, 'internal')
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: { id: second.id, clicked: true } })
    )
  })
})
