// cspell:words libnotify gdbus
import { spawn, execFile, type ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import { Notification } from 'electron'
import {
  NOTIFICATION_EVENT_TYPE,
  kernelLogger,
  type NotificationEvent,
  type NotificationOptions,
  type NotificationShowResult,
} from '@nuxyorg/core'
import { activeWorkers } from '../spawn/active-workers.js'
import { handleDeeplinkUrl } from '../deeplink/dispatch.js'
import { redactDeeplinkUrl } from '../deeplink/redact.js'
import { isSoundName, playThemeSound, resolveSoundFile } from '../sound/play.js'

const log = kernelLogger.child('Notifications')

const APP_NAME = 'Nuxy'
const MAX_ACTIONS = 3
const MAX_TITLE = 200
const MAX_BODY = 2000
const MAX_LABEL = 40
const ACTION_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/
/** freedesktop action key for a click on the notification body. */
const DEFAULT_ACTION = 'default'

/**
 * Backend choice (Linux/GNOME):
 * Electron's `Notification` on Linux goes through libnotify and only wires the
 * "default" action (body click) — `actions` buttons are macOS/Windows only. So
 * on Linux we use `notify-send` (libnotify ≥ 0.8: `--action`, `--print-id`,
 * `--replace-id`), spawned with argv (no shell). With actions it waits for the
 * user and prints the chosen action key on stdout; GNOME maps a body click to
 * the "default" action. If `notify-send` is missing we fall back to Electron
 * (click works, buttons are dropped).
 */
let notifySendAvailable = process.platform === 'linux'

interface ActiveNotification {
  id: string
  extId: string
  tag?: string
  openTool: boolean | string
  actionIds: Set<string>
  /** freedesktop notification id (notify-send backend). */
  nativeId?: number
  child?: ChildProcess
  electron?: Notification
}

const active = new Map<string, ActiveNotification>()
/** `${extId}\0${tag}` → notification id */
const byTag = new Map<string, string>()

function tagKey(extId: string, tag: string): string {
  return `${extId}\0${tag}`
}

/** Validates and normalizes an untrusted `notifications:show` payload. */
export function validateNotificationOptions(payload: unknown): NotificationOptions | string {
  if (typeof payload !== 'object' || payload === null) {
    return 'NOTIFICATION_SHOW: payload must be an object'
  }
  const p = payload as Record<string, unknown>
  if (typeof p.title !== 'string' || p.title.trim() === '') {
    return 'NOTIFICATION_SHOW: title must be a non-empty string'
  }
  if (p.body !== undefined && typeof p.body !== 'string') {
    return 'NOTIFICATION_SHOW: body must be a string'
  }
  if (p.urgency !== undefined && !['low', 'normal', 'critical'].includes(p.urgency as string)) {
    return 'NOTIFICATION_SHOW: urgency must be low | normal | critical'
  }
  if (p.icon !== undefined && typeof p.icon !== 'string') {
    return 'NOTIFICATION_SHOW: icon must be a string'
  }
  if (p.tag !== undefined && typeof p.tag !== 'string') {
    return 'NOTIFICATION_SHOW: tag must be a string'
  }
  if (
    p.openTool !== undefined &&
    typeof p.openTool !== 'boolean' &&
    typeof p.openTool !== 'string'
  ) {
    return 'NOTIFICATION_SHOW: openTool must be a boolean or a deeplink path string'
  }
  if (p.sound !== undefined && !isSoundName(p.sound)) {
    return 'NOTIFICATION_SHOW: sound must be a freedesktop sound name (e.g. alarm-clock-elapsed)'
  }
  const actions: { id: string; label: string }[] = []
  if (p.actions !== undefined) {
    if (!Array.isArray(p.actions)) return 'NOTIFICATION_SHOW: actions must be an array'
    if (p.actions.length > MAX_ACTIONS) {
      return `NOTIFICATION_SHOW: at most ${MAX_ACTIONS} actions`
    }
    for (const a of p.actions as unknown[]) {
      const act = a as { id?: unknown; label?: unknown }
      if (
        typeof act?.id !== 'string' ||
        !ACTION_ID_RE.test(act.id) ||
        act.id === DEFAULT_ACTION ||
        typeof act.label !== 'string' ||
        act.label.trim() === ''
      ) {
        return 'NOTIFICATION_SHOW: each action needs an id ([A-Za-z0-9_.:-], not "default") and a label'
      }
      actions.push({ id: act.id, label: act.label.slice(0, MAX_LABEL) })
    }
  }
  return {
    title: p.title.slice(0, MAX_TITLE),
    body: typeof p.body === 'string' ? p.body.slice(0, MAX_BODY) : undefined,
    urgency: p.urgency as NotificationOptions['urgency'],
    icon: p.icon as string | undefined,
    tag: p.tag as string | undefined,
    actions,
    openTool: (p.openTool as boolean | string | undefined) ?? true,
    ...(p.sound !== undefined ? { sound: p.sound as string } : {}),
  }
}

/** Deeplink URL a body click opens, or null when `openTool` is false. */
export function openToolUrl(extId: string, openTool: boolean | string): string | null {
  if (openTool === false) return null
  if (openTool === true) return `nuxy://${extId}`
  const path = openTool.replace(/^\/+/, '')
  return path ? `nuxy://${extId}/${path}` : `nuxy://${extId}`
}

function postToWorker(extId: string, event: NotificationEvent): void {
  const worker = activeWorkers.get(extId)
  if (!worker) {
    log.warn(`Notification event for "${extId}" dropped: worker not running`)
    return
  }
  worker.postMessage({ kind: 'event', type: NOTIFICATION_EVENT_TYPE, event })
}

function forget(n: ActiveNotification): void {
  if (active.get(n.id) !== n) return
  active.delete(n.id)
  if (n.tag !== undefined && byTag.get(tagKey(n.extId, n.tag)) === n.id) {
    byTag.delete(tagKey(n.extId, n.tag))
  }
}

/** Handles a user activation (body click or action button). Exported for tests. */
export function handleActivation(id: string, actionKey: string): void {
  const n = active.get(id)
  if (!n) return
  if (actionKey === DEFAULT_ACTION) {
    const url = openToolUrl(n.extId, n.openTool)
    if (url) {
      const res = handleDeeplinkUrl(url, 'internal')
      if (!res.ok)
        log.warn(`Notification click deeplink failed (${res.error}): ${redactDeeplinkUrl(url)}`)
    }
    postToWorker(n.extId, { id, ...(n.tag !== undefined ? { tag: n.tag } : {}), clicked: true })
  } else if (n.actionIds.has(actionKey)) {
    postToWorker(n.extId, {
      id,
      ...(n.tag !== undefined ? { tag: n.tag } : {}),
      action: actionKey,
    })
  } else {
    return
  }
  forget(n)
}

function buildNotifySendArgs(
  opts: NotificationOptions,
  extId: string,
  replaceId?: number
): string[] {
  const args = [`--app-name=${APP_NAME}`, '--print-id', `--urgency=${opts.urgency ?? 'normal'}`]
  if (opts.icon) args.push(`--icon=${opts.icon}`)
  if (replaceId !== undefined) args.push(`--replace-id=${replaceId}`)
  // The notification server plays the sound (GNOME keeps it silent in Do Not Disturb).
  if (opts.sound) {
    const file = resolveSoundFile(opts.sound, extId)
    args.push(file ? `--hint=string:sound-file:${file}` : `--hint=string:sound-name:${opts.sound}`)
  }
  // A "default" action makes GNOME report body clicks; it is not rendered as a button.
  args.push(`--action=${DEFAULT_ACTION}=Open`)
  for (const a of opts.actions ?? []) args.push(`--action=${a.id}=${a.label}`)
  args.push('--', opts.title)
  if (opts.body) args.push(opts.body)
  return args
}

function showWithNotifySend(
  n: ActiveNotification,
  opts: NotificationOptions,
  prev?: ActiveNotification
): void {
  const child = spawn('notify-send', buildNotifySendArgs(opts, n.extId, prev?.nativeId), {
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  n.child = child
  let buffer = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk
    let nl: number
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line) continue
      if (n.nativeId === undefined && /^\d+$/.test(line)) {
        n.nativeId = Number(line)
        continue
      }
      handleActivation(n.id, line)
    }
  })
  child.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      log.warn('notify-send not found; falling back to Electron notifications (no action buttons)')
      notifySendAvailable = false
      n.child = undefined
      showWithElectron(n, opts)
      return
    }
    log.error('notify-send failed', { error: err.message })
    forget(n)
  })
  child.on('close', () => {
    if (n.child === child) forget(n)
  })
}

function showWithElectron(n: ActiveNotification, opts: NotificationOptions): void {
  if (!Notification.isSupported()) {
    log.warn('Desktop notifications are not supported on this platform')
    forget(n)
    return
  }
  const actions = opts.actions ?? []
  const notification = new Notification({
    title: opts.title,
    body: opts.body ?? '',
    urgency: opts.urgency,
    icon: opts.icon,
    actions: actions.map((a) => ({ type: 'button' as const, text: a.label })),
  })
  n.electron = notification
  notification.on('click', () => handleActivation(n.id, DEFAULT_ACTION))
  notification.on('action', (_e, index: number) => {
    const a = actions[index]
    if (a) handleActivation(n.id, a.id)
  })
  notification.on('close', () => forget(n))
  notification.show()
  if (opts.sound) void playThemeSound(opts.sound, n.extId)
}

function dismissNative(n: ActiveNotification): void {
  if (n.electron) n.electron.close()
  if (n.nativeId !== undefined) {
    execFile(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.Notifications',
        '--object-path',
        '/org/freedesktop/Notifications',
        '--method',
        'org.freedesktop.Notifications.CloseNotification',
        String(n.nativeId),
      ],
      (err) => {
        if (err) log.warn('CloseNotification failed', { error: err.message })
      }
    )
  }
  // SIGKILL: notify-send must not run any cleanup (the notification may have been replaced).
  n.child?.kill('SIGKILL')
}

export function showNotification(extId: string, opts: NotificationOptions): NotificationShowResult {
  const id = randomUUID()
  const n: ActiveNotification = {
    id,
    extId,
    tag: opts.tag,
    openTool: opts.openTool ?? true,
    actionIds: new Set((opts.actions ?? []).map((a) => a.id)),
  }

  let prev: ActiveNotification | undefined
  if (opts.tag !== undefined) {
    const prevId = byTag.get(tagKey(extId, opts.tag))
    prev = prevId ? active.get(prevId) : undefined
    byTag.set(tagKey(extId, opts.tag), id)
  }
  active.set(id, n)

  if (notifySendAvailable) {
    showWithNotifySend(n, opts, prev)
    if (prev) {
      // The new notify-send replaces the bubble in place; just drop the old waiter.
      active.delete(prev.id)
      prev.child?.kill('SIGKILL')
      prev.child = undefined
    }
  } else {
    if (prev) {
      active.delete(prev.id)
      prev.electron?.close()
    }
    showWithElectron(n, opts)
  }
  return { id }
}

/** Closes a notification owned by `extId`. Unknown / foreign ids are ignored. */
export function closeNotification(extId: string, id: string): void {
  const n = active.get(id)
  if (!n || n.extId !== extId) return
  forget(n)
  dismissNative(n)
}

/** Test helper: reset module state. */
export function __resetNotificationsForTests(useNotifySend: boolean): void {
  active.clear()
  byTag.clear()
  notifySendAvailable = useNotifySend
}
