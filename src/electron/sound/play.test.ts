// cspell:words canberra oga paplay gsettings
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  children: [] as any[],
  existing: new Set<string>(),
  gsettings: { out: 'true\n', err: null as null | Error },
}))

vi.mock('child_process', async () => {
  const { EventEmitter } = await import('events')
  const spawn = vi.fn(() => {
    const child: any = new EventEmitter()
    child.unref = vi.fn()
    h.children.push(child)
    return child
  })
  const execFile = vi.fn((_cmd: string, _args: string[], cb: (e: any, out: string) => void) =>
    cb(h.gsettings.err, h.gsettings.out)
  )
  return { spawn, execFile, default: { spawn, execFile } }
})
vi.mock('fs', () => {
  const existsSync = vi.fn((p: string) => h.existing.has(p))
  return { existsSync, default: { existsSync } }
})
vi.mock('../config/paths.js', () => ({ EXTRACTED_DIR: '/ext' }))
vi.mock('../protocol/resolve.js', () => ({
  resolveExtensionFile: vi.fn((id: string, file: string) => {
    const shared = `/ext/${file}`
    const own = `/ext/${id}/${file}`
    if (h.existing.has(own)) return { absolutePath: own, extDir: `/ext/${id}` }
    if (h.existing.has(shared)) return { absolutePath: shared, extDir: '/ext' }
    return null
  }),
}))
vi.mock('@nuxyorg/core', () => ({
  kernelLogger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), silly: vi.fn() }) },
}))

import { spawn, execFile } from 'child_process'
import {
  isSoundName,
  playThemeSound,
  resolveSoundFile,
  isDoNotDisturb,
  __resetSoundForTests,
} from './play.js'

const enoent = () => Object.assign(new Error('missing'), { code: 'ENOENT' })
const ALARM = (n: string) => `/usr/share/sounds/gnome/default/alarms/${n}.oga`
const FDO = (n: string) => `/usr/share/sounds/freedesktop/stereo/${n}.oga`

beforeEach(() => {
  vi.clearAllMocks()
  h.children.length = 0
  h.existing.clear()
  h.gsettings = { out: 'true\n', err: null }
  __resetSoundForTests()
})

describe('isSoundName', () => {
  it('accepts sound names only, never paths or flags', () => {
    expect(isSoundName('alarm-clock-elapsed')).toBe(true)
    expect(isSoundName('glass-bell')).toBe(true)
    expect(isSoundName('../etc/passwd')).toBe(false)
    expect(isSoundName('-i')).toBe(false)
    expect(isSoundName('Alarm')).toBe(false)
    expect(isSoundName('')).toBe(false)
    expect(isSoundName(42)).toBe(false)
  })
})

describe('resolveSoundFile', () => {
  it('maps GNOME alarm sounds (Clocks) to their file', () => {
    h.existing.add(ALARM('glass-bell'))
    expect(resolveSoundFile('glass-bell')).toBe(ALARM('glass-bell'))
    expect(resolveSoundFile('bell')).toBeNull()
    expect(resolveSoundFile('../x')).toBeNull()
  })
})

describe('resolveSoundFile with an extension', () => {
  it("prefers the calling extension's own sounds/<name>.oga", () => {
    h.existing.add('/ext/com.nuxy.reminders/sounds/kalimba.oga')
    h.existing.add(ALARM('kalimba'))
    expect(resolveSoundFile('kalimba', 'com.nuxy.reminders')).toBe(
      '/ext/com.nuxy.reminders/sounds/kalimba.oga'
    )
  })

  it("never uses another folder's sounds (shared fallback)", () => {
    h.existing.add('/ext/sounds/kalimba.oga')
    expect(resolveSoundFile('kalimba', 'com.nuxy.reminders')).toBeNull()
  })

  it('plays an extension sound file at the reduced volume', async () => {
    h.existing.add('/ext/com.nuxy.reminders/sounds/kalimba.oga')
    await playThemeSound('kalimba', 'com.nuxy.reminders')
    expect(spawn).toHaveBeenCalledWith(
      'pw-play',
      ['--volume=0.2', '/ext/com.nuxy.reminders/sounds/kalimba.oga'],
      expect.anything()
    )
  })
})

describe('isDoNotDisturb', () => {
  it('is on when GNOME hides notification banners', async () => {
    h.gsettings.out = 'false\n'
    expect(await isDoNotDisturb()).toBe(true)
    expect(execFile).toHaveBeenCalledWith(
      'gsettings',
      ['get', 'org.gnome.desktop.notifications', 'show-banners'],
      expect.any(Function)
    )
  })

  it('is off when banners show or gsettings is unavailable', async () => {
    expect(await isDoNotDisturb()).toBe(false)
    h.gsettings.err = enoent()
    expect(await isDoNotDisturb()).toBe(false)
  })
})

describe('playThemeSound', () => {
  it('stays silent in Do Not Disturb', async () => {
    h.gsettings.out = 'false\n'
    await playThemeSound('alarm-clock-elapsed')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('plays a GNOME alarm sound file directly', async () => {
    h.existing.add(ALARM('glass-bell'))
    await playThemeSound('glass-bell')
    expect(spawn).toHaveBeenCalledWith(
      'pw-play',
      ['--volume=0.2', ALARM('glass-bell')],
      expect.anything()
    )
  })

  it('plays theme sounds with canberra-gtk-play (argv, no shell)', async () => {
    await playThemeSound('alarm-clock-elapsed')
    expect(spawn).toHaveBeenCalledWith(
      'canberra-gtk-play',
      ['-i', 'alarm-clock-elapsed', '-d', 'Nuxy', '-V', '-13.98'],
      expect.objectContaining({ stdio: 'ignore' })
    )
  })

  it('ignores invalid names', async () => {
    await playThemeSound('../x')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('falls back to pw-play on the freedesktop file when canberra is missing', async () => {
    h.existing.add(FDO('bell'))
    await playThemeSound('bell')
    h.children[0].emit('error', enoent())
    expect(spawn).toHaveBeenLastCalledWith(
      'pw-play',
      ['--volume=0.2', FDO('bell')],
      expect.anything()
    )
    await playThemeSound('bell')
    expect(vi.mocked(spawn).mock.calls[2][0]).toBe('pw-play')
  })

  it('then tries paplay, and gives up quietly when no player exists', async () => {
    h.existing.add(FDO('bell'))
    await playThemeSound('bell')
    h.children[0].emit('error', enoent())
    h.children[1].emit('error', enoent())
    expect(spawn).toHaveBeenLastCalledWith(
      'paplay',
      ['--volume=13107', FDO('bell')],
      expect.anything()
    )
    h.children[2].emit('error', enoent())
    expect(spawn).toHaveBeenCalledTimes(3)
  })

  it('skips file players when the sound file does not exist', async () => {
    await playThemeSound('bell')
    h.children[0].emit('error', enoent())
    expect(spawn).toHaveBeenCalledTimes(1)
  })
})
