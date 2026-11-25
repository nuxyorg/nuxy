// cspell:words hyprpicker xcolor wlroots slurp SWAYSOCK labwc niri wayfire gjs PyGObject
import type { Missing, PickMethod, PickResult, PickerSetting } from '../types.ts'

/** How long the user has to click a pixel, in seconds. */
export const PICK_LIMIT_S = 60
/** Which package provides each program, for the "required: X" message. */
export const PACKAGES: Record<string, string> = {
  gjs: 'gjs',
  hyprpicker: 'hyprpicker',
  grim: 'grim',
  slurp: 'slurp',
  xcolor: 'xcolor',
  magick: 'imagemagick',
}

export function missing(program: string): Missing {
  return { program, pkg: PACKAGES[program] ?? program }
}

const WLROOTS = /hyprland|sway|river|wayfire|labwc|niri/i

/** The pickers to try, in order, for this session. */
export function pickerPlan(
  setting: PickerSetting,
  env: Record<string, string | undefined>
): PickMethod[] {
  if (setting !== 'auto') return [setting]
  const session = (env.XDG_SESSION_TYPE ?? '').toLowerCase()
  const desktop = env.XDG_CURRENT_DESKTOP ?? ''
  if (env.HYPRLAND_INSTANCE_SIGNATURE || env.SWAYSOCK || WLROOTS.test(desktop)) {
    return ['hyprpicker', 'grim', 'portal']
  }
  if (session === 'wayland') return ['portal', 'hyprpicker', 'grim']
  if (session === 'x11') return ['xcolor', 'portal']
  return ['portal', 'hyprpicker', 'xcolor']
}

/*
 * The portal ties a request to the D-Bus connection that made it and drops it when that
 * connection goes away, so PickColor must be called and its Response awaited on the same
 * connection: a one-shot `gdbus call` never gets an answer. Each helper subscribes to the
 * request's Response first (path predicted from its own unique name), calls PickColor, then
 * prints `RESPONSE <code> [r g b]` (0..1 doubles) or `TIMEOUT` and exits.
 */

export const PORTAL_GJS = `
const { Gio, GLib } = imports.gi
const token = ARGV[0]
const bus = Gio.DBus.session
const path = '/org/freedesktop/portal/desktop/request/' + bus.get_unique_name().slice(1).replace(/\\./g, '_') + '/' + token
const loop = new GLib.MainLoop(null, false)
bus.signal_subscribe('org.freedesktop.portal.Desktop', 'org.freedesktop.portal.Request', 'Response', path, null, Gio.DBusSignalFlags.NONE, (c, s, p, i, n, params) => {
  const [code, results] = params.recursiveUnpack()
  print(results.color ? 'RESPONSE ' + code + ' ' + results.color.join(' ') : 'RESPONSE ' + code)
  loop.quit()
})
bus.call_sync('org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Screenshot', 'PickColor', new GLib.Variant('(sa{sv})', ['', { handle_token: new GLib.Variant('s', token) }]), null, Gio.DBusCallFlags.NONE, 10000, null)
GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ${PICK_LIMIT_S}, () => { print('TIMEOUT'); loop.quit(); return false })
loop.run()
`

export const PORTAL_PY = `
import sys
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib
token = sys.argv[1]
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
path = '/org/freedesktop/portal/desktop/request/' + bus.get_unique_name()[1:].replace('.', '_') + '/' + token
loop = GLib.MainLoop()
def on_response(c, s, p, i, n, params):
    code, results = params.unpack()
    color = results.get('color')
    print('RESPONSE %d%s' % (code, ''.join(' %r' % float(v) for v in color) if color else ''), flush=True)
    loop.quit()
bus.signal_subscribe('org.freedesktop.portal.Desktop', 'org.freedesktop.portal.Request', 'Response', path, None, Gio.DBusSignalFlags.NONE, on_response)
bus.call_sync('org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Screenshot', 'PickColor', GLib.Variant('(sa{sv})', ('', {'handle_token': GLib.Variant('s', token)})), None, Gio.DBusCallFlags.NONE, 10000, None)
def on_timeout():
    print('TIMEOUT', flush=True)
    loop.quit()
    return False
GLib.timeout_add_seconds(${PICK_LIMIT_S}, on_timeout)
loop.run()
`

const byteHex = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0')

/** A helper's `RESPONSE <code> [r g b]` line: code 0 = picked, 1 = cancelled. */
export function parsePortalOutput(text: string): { code: number; hex: string | null } | null {
  const m = /^RESPONSE (\d+)(?: ([-\d.e]+) ([-\d.e]+) ([-\d.e]+))?\s*$/m.exec(text)
  if (!m) return null
  const hex = m[2] ? `#${m.slice(2, 5).map(Number).map(byteHex).join('')}` : null
  return { code: Number(m[1]), hex }
}

/** `#RRGGBB` (hyprpicker, xcolor). */
export function parseHexOutput(text: string): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(text.trim())
  return m ? `#${m[1].toLowerCase()}` : null
}

/** The last 3 bytes of grim's PPM through `od -An -tu1`: `255 136 0`. */
export function parseGrimPixel(text: string): string | null {
  const v = text.trim().split(/\s+/).map(Number)
  if (v.length !== 3 || v.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return `#${v.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

export const GRIM_SCRIPT = 'grim -g "$(slurp -p)" -t ppm - | tail -c 3 | od -An -tu1'

/** A finished command, or the program that does not exist. */
export type Run =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; program: string }

export interface PickerDeps {
  /** Runs `cmd` with a time limit in seconds. */
  exec: (cmd: string, args: string[], secs: number) => Promise<Run>
  token: () => string
}

type Step = PickResult | { status: 'next'; missing?: Missing }

/** `timeout` exits 124 when it had to stop the command. */
const TIMED_OUT = 124

async function portal(deps: PickerDeps): Promise<Step> {
  const token = deps.token()
  const helpers: Array<[string, string[]]> = [
    ['gjs', ['-c', PORTAL_GJS, token]],
    ['python3', ['-I', '-c', PORTAL_PY, token]],
  ]
  let noGjs = false
  for (const [cmd, args] of helpers) {
    const r = await deps.exec(cmd, args, PICK_LIMIT_S + 5)
    if (!r.ok) {
      if (cmd === 'gjs') noGjs = true
      continue
    }
    const res = parsePortalOutput(r.stdout)
    if (res) {
      if (res.code === 0 && res.hex) return { status: 'ok', hex: res.hex, method: 'portal' }
      if (res.code === 1) return { status: 'cancelled' }
      return { status: 'failed', message: `portal response ${res.code}` }
    }
    // The user had their chance: do not open a second picker.
    if (r.code === TIMED_OUT || /^TIMEOUT$/m.test(r.stdout)) {
      return { status: 'failed', message: 'timeout' }
    }
    // No PyGObject, no portal, or no PickColor in it: try the next helper, then picker.
  }
  return noGjs ? { status: 'next', missing: missing('gjs') } : { status: 'next' }
}

async function simple(deps: PickerDeps, method: 'hyprpicker' | 'xcolor'): Promise<Step> {
  const args = method === 'hyprpicker' ? ['-f', 'hex'] : ['--format', 'hex']
  const r = await deps.exec(method, args, PICK_LIMIT_S)
  if (!r.ok) return { status: 'next', missing: missing(method) }
  const hex = parseHexOutput(r.stdout)
  return hex ? { status: 'ok', hex, method } : { status: 'cancelled' }
}

async function grim(deps: PickerDeps): Promise<Step> {
  const r = await deps.exec('sh', ['-c', GRIM_SCRIPT], PICK_LIMIT_S)
  if (!r.ok) return { status: 'next', missing: missing('grim') }
  const gone = /(grim|slurp)\b[^\n]*not found/.exec(r.stderr)
  if (gone) return { status: 'next', missing: missing(gone[1]) }
  const hex = parseGrimPixel(r.stdout)
  return hex ? { status: 'ok', hex, method: 'grim' } : { status: 'cancelled' }
}

/** Tries each picker in turn; a missing one falls through, a cancel stops. */
export async function runPicker(methods: PickMethod[], deps: PickerDeps): Promise<PickResult> {
  const absent: Missing[] = []
  for (const method of methods) {
    let step: Step
    if (method === 'portal') step = await portal(deps)
    else if (method === 'grim') step = await grim(deps)
    else step = await simple(deps, method)
    if (step.status !== 'next') return step
    if (step.missing && !absent.some((m) => m.program === step.missing!.program)) {
      absent.push(step.missing)
    }
  }
  if (absent.length) return { status: 'missing', missing: absent }
  return { status: 'failed', message: 'no picker available' }
}
