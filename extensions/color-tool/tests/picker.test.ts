// cspell:words hyprpicker xcolor wlroots objectpath SWAYSOCK
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  PICK_LIMIT_S,
  parseGrimPixel,
  parseHandle,
  parseHexOutput,
  parsePortalResponse,
  pickerPlan,
  portalCallArgs,
  runPicker,
  type PickerDeps,
  type Run,
} from '../utils/picker.ts'

const HANDLE = '/org/freedesktop/portal/desktop/request/1_88/nuxy_color_7'
const RESPONSE = `${HANDLE}: org.freedesktop.portal.Request.Response (uint32 0, {'color': <(1.0, 0.53333333333333333, 0.0)>})`

describe('pickerPlan', () => {
  it.each([
    [
      { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' },
      ['portal', 'hyprpicker', 'grim'],
    ],
    [{ XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'KDE' }, ['portal', 'hyprpicker', 'grim']],
    [
      {
        XDG_SESSION_TYPE: 'wayland',
        XDG_CURRENT_DESKTOP: 'Hyprland',
        HYPRLAND_INSTANCE_SIGNATURE: 'x',
      },
      ['hyprpicker', 'grim', 'portal'],
    ],
    [{ XDG_SESSION_TYPE: 'wayland', SWAYSOCK: '/run/sway.sock' }, ['hyprpicker', 'grim', 'portal']],
    [{ XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'XFCE' }, ['xcolor', 'portal']],
    [{}, ['portal', 'hyprpicker', 'xcolor']],
  ])('auto on %o', (env, plan) => expect(pickerPlan('auto', env)).toEqual(plan))

  it('a chosen picker is the only one tried', () => {
    expect(pickerPlan('xcolor', { XDG_SESSION_TYPE: 'wayland' })).toEqual(['xcolor'])
  })
})

describe('picker output parsers', () => {
  it("the portal's request handle", () => {
    expect(parseHandle(`(objectpath '${HANDLE}',)\n`)).toBe(HANDLE)
    expect(parseHandle('Error: GDBus.Error')).toBeNull()
  })

  it("the portal's (ddd) reply", () => {
    expect(parsePortalResponse(`noise\n${RESPONSE}\n`, HANDLE)).toEqual({ code: 0, hex: '#ff8800' })
    expect(
      parsePortalResponse(
        `${HANDLE}: org.freedesktop.portal.Request.Response (uint32 1, @a{sv} {})`,
        HANDLE
      )
    ).toEqual({ code: 1, hex: null })
    // Another request's answer is ignored.
    expect(parsePortalResponse(RESPONSE.replace('nuxy_color_7', 'other'), HANDLE)).toBeNull()
    expect(parsePortalResponse('', HANDLE)).toBeNull()
  })

  it('hyprpicker / xcolor hex', () => {
    expect(parseHexOutput('#FF8800\n')).toBe('#ff8800')
    expect(parseHexOutput('ff8800')).toBe('#ff8800')
    expect(parseHexOutput('')).toBeNull()
    expect(parseHexOutput('rgb(1,2,3)')).toBeNull()
  })

  it('grim PPM pixel (through od)', () => {
    expect(parseGrimPixel(' 255 136   0\n')).toBe('#ff8800')
    expect(parseGrimPixel('')).toBeNull()
    expect(parseGrimPixel('300 1 2')).toBeNull()
  })

  it('the gdbus call asks for PickColor with our token', () => {
    const args = portalCallArgs('nuxy_color_7')
    expect(args).toEqual([
      'call',
      '--session',
      '--dest',
      'org.freedesktop.portal.Desktop',
      '--object-path',
      '/org/freedesktop/portal/desktop',
      '--method',
      'org.freedesktop.portal.Screenshot.PickColor',
      '',
      "{'handle_token': <'nuxy_color_7'>}",
    ])
  })
})

/** A fake `gdbus monitor` process. */
function fakeMonitor() {
  let onData: (s: string) => void = () => {}
  let onClose: (c: number | null) => void = () => {}
  const handle = {
    onData: (h: (s: string) => void) => (onData = h),
    onClose: (h: (c: number | null) => void) => (onClose = h),
    kill: vi.fn(() => onClose(null)),
  }
  return { handle, emit: (s: string) => onData(s), close: (c: number | null) => onClose(c) }
}

describe('runPicker', () => {
  let execs: Array<{ cmd: string; args: string[]; secs: number }>
  let programs: Record<string, (args: string[]) => Run>
  let monitor: ReturnType<typeof fakeMonitor>
  let spawned: Array<{ cmd: string; args: string[] }>
  let deps: PickerDeps

  beforeEach(() => {
    vi.useFakeTimers()
    execs = []
    spawned = []
    monitor = fakeMonitor()
    programs = {}
    deps = {
      exec: async (cmd, args, secs) => {
        execs.push({ cmd, args, secs })
        const p = programs[cmd]
        return p ? p(args) : { ok: false, program: cmd }
      },
      spawnMonitor: (cmd, args) => {
        spawned.push({ cmd, args })
        queueMicrotask(() =>
          monitor.emit(
            'Monitoring signals from all objects owned by org.freedesktop.portal.Desktop\n'
          )
        )
        return monitor.handle
      },
      token: () => 'nuxy_color_7',
    }
  })
  afterEach(() => vi.useRealTimers())

  const ok = (stdout: string, code = 0): Run => ({ ok: true, code, stdout, stderr: '' })

  it('portal: monitors first, calls PickColor, returns the picked color and stops monitoring', async () => {
    programs.gdbus = () => {
      setTimeout(() => monitor.emit(`${RESPONSE.slice(0, 40)}`), 10)
      setTimeout(() => monitor.emit(`${RESPONSE.slice(40)}\n`), 20)
      return ok(`(objectpath '${HANDLE}',)\n`)
    }
    const p = runPicker(['portal'], deps)
    await vi.advanceTimersByTimeAsync(100)
    expect(await p).toEqual({ status: 'ok', hex: '#ff8800', method: 'portal' })
    expect(spawned[0].args).toEqual([
      'monitor',
      '--session',
      '--dest',
      'org.freedesktop.portal.Desktop',
    ])
    expect(execs[0].secs).toBeLessThanOrEqual(10)
    expect(monitor.handle.kill).toHaveBeenCalled()
  })

  it('portal: Esc in the picker is a cancel, not a fallback', async () => {
    programs.gdbus = () => {
      setTimeout(
        () =>
          monitor.emit(
            `${HANDLE}: org.freedesktop.portal.Request.Response (uint32 1, @a{sv} {})\n`
          ),
        5
      )
      return ok(`(objectpath '${HANDLE}',)\n`)
    }
    programs.hyprpicker = () => ok('#000000')
    const p = runPicker(['portal', 'hyprpicker'], deps)
    await vi.advanceTimersByTimeAsync(50)
    expect(await p).toEqual({ status: 'cancelled' })
    expect(execs.some((e) => e.cmd === 'hyprpicker')).toBe(false)
  })

  it('portal: no answer within the time limit stops the monitor', async () => {
    programs.gdbus = () => ok(`(objectpath '${HANDLE}',)\n`)
    const p = runPicker(['portal'], deps)
    await vi.advanceTimersByTimeAsync(PICK_LIMIT_S * 1000 + 100)
    expect(await p).toEqual({ status: 'failed', message: 'timeout' })
    expect(monitor.handle.kill).toHaveBeenCalled()
  })

  it('portal without PickColor falls through to the next picker', async () => {
    programs.gdbus = () => ({
      ok: true,
      code: 1,
      stdout: '',
      stderr: 'Error: GDBus.Error:org.freedesktop.DBus.Error.UnknownMethod: No such method',
    })
    programs.hyprpicker = () => ok('#00FF00\n')
    const p = runPicker(['portal', 'hyprpicker'], deps)
    await vi.advanceTimersByTimeAsync(50)
    expect(await p).toEqual({ status: 'ok', hex: '#00ff00', method: 'hyprpicker' })
  })

  it('missing programs are collected and reported, never thrown', async () => {
    monitor = fakeMonitor()
    deps.spawnMonitor = (cmd, args) => {
      spawned.push({ cmd, args })
      queueMicrotask(() => monitor.close(127))
      return monitor.handle
    }
    const p = runPicker(['portal', 'hyprpicker', 'grim'], deps)
    await vi.advanceTimersByTimeAsync(50)
    expect(await p).toEqual({
      status: 'missing',
      missing: [
        { program: 'gdbus', pkg: 'glib2' },
        { program: 'hyprpicker', pkg: 'hyprpicker' },
        { program: 'grim', pkg: 'grim' },
      ],
    })
  })

  it('grim + slurp through sh; a missing slurp is named', async () => {
    programs.sh = () => ({
      ok: true,
      code: 0,
      stdout: '',
      stderr: 'sh: line 1: slurp: command not found\n',
    })
    const p = runPicker(['grim'], deps)
    await vi.advanceTimersByTimeAsync(10)
    expect(await p).toEqual({ status: 'missing', missing: [{ program: 'slurp', pkg: 'slurp' }] })
    programs.sh = () => ok(' 255 136   0\n')
    expect(await runPicker(['grim'], deps)).toEqual({
      status: 'ok',
      hex: '#ff8800',
      method: 'grim',
    })
  })

  it('xcolor / hyprpicker: empty output is a cancel', async () => {
    programs.xcolor = () => ok('', 1)
    expect(await runPicker(['xcolor'], deps)).toEqual({ status: 'cancelled' })
    expect(execs.at(-1)!.secs).toBe(PICK_LIMIT_S)
  })
})
