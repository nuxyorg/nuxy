// cspell:words hyprpicker xcolor wlroots SWAYSOCK gjs
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  PICK_LIMIT_S,
  PORTAL_GJS,
  PORTAL_PY,
  parseGrimPixel,
  parseHexOutput,
  parsePortalOutput,
  pickerPlan,
  runPicker,
  type PickerDeps,
  type Run,
} from '../utils/picker.ts'

const RESPONSE = 'RESPONSE 0 1 0.5333333333333333 0'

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
  it("the portal helper's answer", () => {
    expect(parsePortalOutput(`noise\n${RESPONSE}\n`)).toEqual({ code: 0, hex: '#ff8800' })
    expect(parsePortalOutput('RESPONSE 0 1.0 0.23529411764705882 0.019607843137254902')).toEqual({
      code: 0,
      hex: '#ff3c05',
    })
    expect(parsePortalOutput('RESPONSE 1\n')).toEqual({ code: 1, hex: null })
    expect(parsePortalOutput('TIMEOUT\n')).toBeNull()
    expect(parsePortalOutput('')).toBeNull()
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

  it('the helpers call PickColor and wait for Response on the same connection', () => {
    for (const script of [PORTAL_GJS, PORTAL_PY]) {
      expect(script).toContain('org.freedesktop.portal.Screenshot')
      expect(script).toContain('PickColor')
      expect(script).toContain('Response')
      expect(script).toContain('handle_token')
      expect(script).toContain(String(PICK_LIMIT_S))
    }
  })
})

describe('runPicker', () => {
  let execs: Array<{ cmd: string; args: string[]; secs: number }>
  let programs: Record<string, (args: string[]) => Run>
  let deps: PickerDeps

  beforeEach(() => {
    vi.useFakeTimers()
    execs = []
    programs = {}
    deps = {
      exec: async (cmd, args, secs) => {
        execs.push({ cmd, args, secs })
        const p = programs[cmd]
        return p ? p(args) : { ok: false, program: cmd }
      },
      token: () => 'nuxy_color_7',
    }
  })
  afterEach(() => vi.useRealTimers())

  const ok = (stdout: string, code = 0): Run => ({ ok: true, code, stdout, stderr: '' })

  it('portal: gjs calls PickColor and waits for the answer in one process', async () => {
    programs.gjs = () => ok(`${RESPONSE}\n`)
    expect(await runPicker(['portal'], deps)).toEqual({
      status: 'ok',
      hex: '#ff8800',
      method: 'portal',
    })
    expect(execs).toHaveLength(1)
    expect(execs[0].cmd).toBe('gjs')
    expect(execs[0].args).toEqual(['-c', PORTAL_GJS, 'nuxy_color_7'])
    expect(execs[0].secs).toBeGreaterThan(PICK_LIMIT_S)
  })

  it('portal: without gjs, python3 with PyGObject does the same', async () => {
    programs.python3 = () => ok(`${RESPONSE}\n`)
    expect(await runPicker(['portal'], deps)).toEqual({
      status: 'ok',
      hex: '#ff8800',
      method: 'portal',
    })
    expect(execs.map((e) => e.cmd)).toEqual(['gjs', 'python3'])
    expect(execs[1].args).toEqual(['-I', '-c', PORTAL_PY, 'nuxy_color_7'])
  })

  it('portal: Esc in the picker is a cancel, not a fallback', async () => {
    programs.gjs = () => ok('RESPONSE 1\n')
    programs.hyprpicker = () => ok('#000000')
    expect(await runPicker(['portal', 'hyprpicker'], deps)).toEqual({ status: 'cancelled' })
    expect(execs.some((e) => e.cmd === 'hyprpicker')).toBe(false)
  })

  it('portal: no answer within the time limit is a failure, not a second attempt', async () => {
    programs.gjs = () => ok('TIMEOUT\n')
    programs.python3 = () => ok(`${RESPONSE}\n`)
    expect(await runPicker(['portal'], deps)).toEqual({ status: 'failed', message: 'timeout' })
    expect(execs.map((e) => e.cmd)).toEqual(['gjs'])
    programs.gjs = () => ok('', 124)
    expect(await runPicker(['portal'], deps)).toEqual({ status: 'failed', message: 'timeout' })
  })

  it('portal without PickColor falls through to the next picker', async () => {
    const noMethod: Run = {
      ok: true,
      code: 1,
      stdout: '',
      stderr: 'GDBus.Error:org.freedesktop.DBus.Error.UnknownMethod: No such method',
    }
    programs.gjs = () => noMethod
    programs.python3 = () => noMethod
    programs.hyprpicker = () => ok('#00FF00\n')
    expect(await runPicker(['portal', 'hyprpicker'], deps)).toEqual({
      status: 'ok',
      hex: '#00ff00',
      method: 'hyprpicker',
    })
  })

  it('missing programs are collected and reported, never thrown', async () => {
    // python3 without PyGObject: ImportError, exit 1.
    programs.python3 = () => ({ ok: true, code: 1, stdout: '', stderr: "No module named 'gi'" })
    expect(await runPicker(['portal', 'hyprpicker', 'grim'], deps)).toEqual({
      status: 'missing',
      missing: [
        { program: 'gjs', pkg: 'gjs' },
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
