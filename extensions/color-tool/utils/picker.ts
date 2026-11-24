// cspell:words hyprpicker xcolor wlroots slurp gdbus SWAYSOCK labwc niri wayfire objectpath
import type { SpawnHandle } from '@nuxyorg/core'
import type { Missing, PickMethod, PickResult, PickerSetting } from '../types.ts'

/** How long the user has to click a pixel, in seconds. */
export const PICK_LIMIT_S = 60
/** The `gdbus call` itself returns at once (the answer comes as a signal). */
export const CALL_LIMIT_S = 10
/** Wait this long for `gdbus monitor` to print its banner before calling anyway. */
const MONITOR_READY_MS = 1000

export const PORTAL_DEST = 'org.freedesktop.portal.Desktop'
const PORTAL_PATH = '/org/freedesktop/portal/desktop'

/** Which package provides each program, for the "required: X" message. */
export const PACKAGES: Record<string, string> = {
  gdbus: 'glib2',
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

export function portalCallArgs(token: string): string[] {
  return [
    'call',
    '--session',
    '--dest',
    PORTAL_DEST,
    '--object-path',
    PORTAL_PATH,
    '--method',
    'org.freedesktop.portal.Screenshot.PickColor',
    '',
    `{'handle_token': <'${token}'>}`,
  ]
}

export const MONITOR_ARGS = ['monitor', '--session', '--dest', PORTAL_DEST]

/** `(objectpath '/org/…/request/1_88/token',)` → the request path. */
export function parseHandle(stdout: string): string | null {
  return /objectpath '([^']+)'/.exec(stdout)?.[1] ?? null
}

const byteHex = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0')

/** The Request.Response signal for `handle` in `gdbus monitor` output: code 0 = picked, 1 = cancelled. */
export function parsePortalResponse(
  text: string,
  handle: string
): { code: number; hex: string | null } | null {
  for (const line of text.split('\n')) {
    if (!line.startsWith(`${handle}:`) || !line.includes('Request.Response')) continue
    const code = /Response \(uint32 (\d+)/.exec(line)
    if (!code) continue
    const color = /'color': <\(([-\d.e]+), ([-\d.e]+), ([-\d.e]+)\)>/.exec(line)
    const hex = color ? `#${color.slice(1, 4).map(Number).map(byteHex).join('')}` : null
    return { code: Number(code[1]), hex }
  }
  return null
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
  /** Starts `gdbus monitor` (the caller adds its own time limit). */
  spawnMonitor: (cmd: string, args: string[]) => SpawnHandle
  token: () => string
}

type Step = PickResult | { status: 'next'; missing?: Missing }

async function portal(deps: PickerDeps): Promise<Step> {
  const monitor = deps.spawnMonitor('gdbus', MONITOR_ARGS)
  let buffer = ''
  let closed: number | null | undefined
  let wake: (() => void) | null = null
  const notify = () => {
    const w = wake
    wake = null
    w?.()
  }
  monitor.onData((chunk) => {
    buffer += chunk
    notify()
  })
  monitor.onClose((code) => {
    closed = code
    notify()
  })
  const stop = () => {
    try {
      monitor.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
  /** Waits until `done()` or `ms` pass; true when `done()`. */
  const waitFor = async (done: () => boolean, ms: number): Promise<boolean> => {
    const deadline = Date.now() + ms
    while (!done()) {
      const left = deadline - Date.now()
      if (left <= 0 || closed !== undefined) return done()
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left)
        wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
    return true
  }

  await waitFor(() => buffer.includes('Monitoring'), MONITOR_READY_MS)
  if (closed !== undefined && !buffer.includes('Monitoring')) {
    return closed === 127 ? { status: 'next', missing: missing('gdbus') } : { status: 'next' }
  }
  const call = await deps.exec('gdbus', portalCallArgs(deps.token()), CALL_LIMIT_S)
  if (!call.ok) {
    stop()
    return { status: 'next', missing: missing('gdbus') }
  }
  const handle = call.code === 0 ? parseHandle(call.stdout) : null
  if (!handle) {
    // No portal, or no PickColor in it: try the next picker.
    stop()
    return { status: 'next' }
  }
  let answer: ReturnType<typeof parsePortalResponse> = null
  await waitFor(() => (answer = parsePortalResponse(buffer, handle)) !== null, PICK_LIMIT_S * 1000)
  stop()
  const res = answer as ReturnType<typeof parsePortalResponse>
  if (!res) return { status: 'failed', message: 'timeout' }
  if (res.code === 0 && res.hex) return { status: 'ok', hex: res.hex, method: 'portal' }
  if (res.code === 1) return { status: 'cancelled' }
  return { status: 'failed', message: `portal response ${res.code}` }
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
