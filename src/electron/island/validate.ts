import { isSoundName } from '../sound/play.js'
import type { IslandAction, IslandOptions, IslandPriority, IslandStatus } from '@nuxyorg/core'

const MAX_TITLE = 120
const MAX_BODY = 300
const MAX_LABEL = 24
const MAX_ACTIONS = 2
const MIN_DURATION = 1500
const MAX_DURATION = 60_000
const DEFAULT_DURATION = 6000
const ACTION_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/
const PRIORITIES: readonly IslandPriority[] = ['low', 'normal', 'high', 'urgent']

export type NormalizedIslandOptions = Required<
  Pick<IslandOptions, 'title' | 'priority' | 'duration' | 'actions' | 'openTool'>
> &
  Pick<IslandOptions, 'body' | 'icon' | 'tag' | 'sound'>

/** Validates and normalizes an untrusted `island:show` payload. Returns an error string on failure. */
export function validateIslandOptions(payload: unknown): NormalizedIslandOptions | string {
  if (typeof payload !== 'object' || payload === null) {
    return 'ISLAND_SHOW: payload must be an object'
  }
  const p = payload as Record<string, unknown>
  if (typeof p.title !== 'string' || !p.title.trim()) {
    return 'ISLAND_SHOW: title must be a non-empty string'
  }
  for (const key of ['body', 'icon', 'tag'] as const) {
    if (p[key] !== undefined && typeof p[key] !== 'string') {
      return `ISLAND_SHOW: ${key} must be a string`
    }
  }
  if (p.priority !== undefined && !PRIORITIES.includes(p.priority as IslandPriority)) {
    return 'ISLAND_SHOW: priority must be low | normal | high | urgent'
  }
  if (p.duration !== undefined && (typeof p.duration !== 'number' || !isFinite(p.duration))) {
    return 'ISLAND_SHOW: duration must be a number (ms)'
  }
  if (
    p.openTool !== undefined &&
    typeof p.openTool !== 'boolean' &&
    typeof p.openTool !== 'string'
  ) {
    return 'ISLAND_SHOW: openTool must be a boolean or a deeplink path string'
  }
  if (p.sound !== undefined && !isSoundName(p.sound)) {
    return 'ISLAND_SHOW: sound must be a freedesktop sound name (e.g. alarm-clock-elapsed)'
  }
  const actions: IslandAction[] = []
  if (p.actions !== undefined) {
    if (!Array.isArray(p.actions)) return 'ISLAND_SHOW: actions must be an array'
    if (p.actions.length > MAX_ACTIONS) return `ISLAND_SHOW: at most ${MAX_ACTIONS} actions`
    for (const a of p.actions) {
      const act = a as Partial<IslandAction> | null
      if (
        !act ||
        typeof act.id !== 'string' ||
        !ACTION_ID_RE.test(act.id) ||
        typeof act.label !== 'string' ||
        !act.label.trim()
      ) {
        return 'ISLAND_SHOW: each action needs an id ([A-Za-z0-9_.:-]) and a label'
      }
      actions.push({ id: act.id, label: act.label.slice(0, MAX_LABEL) })
    }
  }
  const duration = Math.min(
    MAX_DURATION,
    Math.max(MIN_DURATION, (p.duration as number | undefined) ?? DEFAULT_DURATION)
  )
  return {
    title: p.title.trim().slice(0, MAX_TITLE),
    body: typeof p.body === 'string' ? p.body.slice(0, MAX_BODY) : undefined,
    icon: p.icon as string | undefined,
    tag: p.tag as string | undefined,
    priority: (p.priority as IslandPriority | undefined) ?? 'normal',
    duration,
    actions,
    openTool: (p.openTool as boolean | string | undefined) ?? true,
    ...(p.sound !== undefined ? { sound: p.sound as string } : {}),
  }
}

/** Validates an untrusted `island:setStatus` payload; `null` clears the status. */
export function validateIslandStatus(payload: unknown): IslandStatus | null | string {
  if (payload === null || payload === undefined) return null
  if (typeof payload !== 'object') return 'ISLAND_SET_STATUS: payload must be an object or null'
  const p = payload as Record<string, unknown>
  if (typeof p.title !== 'string' || !p.title.trim()) {
    return 'ISLAND_SET_STATUS: title must be a non-empty string'
  }
  for (const key of ['body', 'icon'] as const) {
    if (p[key] !== undefined && typeof p[key] !== 'string') {
      return `ISLAND_SET_STATUS: ${key} must be a string`
    }
  }
  if (p.endsAt !== undefined && (typeof p.endsAt !== 'number' || !isFinite(p.endsAt))) {
    return 'ISLAND_SET_STATUS: endsAt must be an epoch ms number'
  }
  if (
    p.openTool !== undefined &&
    typeof p.openTool !== 'boolean' &&
    typeof p.openTool !== 'string'
  ) {
    return 'ISLAND_SET_STATUS: openTool must be a boolean or a deeplink path string'
  }
  return {
    title: p.title.trim().slice(0, MAX_TITLE),
    body: typeof p.body === 'string' ? p.body.slice(0, MAX_BODY) : undefined,
    icon: p.icon as string | undefined,
    endsAt: p.endsAt as number | undefined,
    openTool: (p.openTool as boolean | string | undefined) ?? true,
  }
}

export type IslandEdge = 'top' | 'bottom' | 'left' | 'right'

export interface IslandRect {
  x: number
  y: number
  width: number
  height: number
}

/** Panel dot geometry reported by the GNOME extension (stage coordinates). */
export interface IslandAnchor extends IslandRect {
  /** Monitor edge the panel sits on; the island grows away from it. */
  edge: IslandEdge
  monitor: IslandRect
  /** The panel the dot sits in; the open island goes beyond it. */
  panel?: IslandRect
}

export type IslandSocketCommand =
  | { kind: 'anchor'; anchor: IslandAnchor }
  | { kind: 'click' }
  | { kind: 'fullscreen'; fullscreen: boolean }
  | { kind: 'bye' }
  | { kind: 'dismiss' }
  | { kind: 'window'; rect: IslandRect }
  | { kind: 'invalid' }

const EDGES: readonly IslandEdge[] = ['top', 'bottom', 'left', 'right']

function isRect(r: unknown): r is IslandRect {
  const o = r as IslandRect
  return (
    !!o &&
    typeof o === 'object' &&
    [o.x, o.y, o.width, o.height].every((n) => typeof n === 'number' && isFinite(n))
  )
}

/**
 * Which monitor edge a panel sits on, from its shape: a wide panel is top or
 * bottom, a tall one left or right. More reliable than "nearest edge to the
 * dot", which is ambiguous for dots near a corner.
 */
export function panelEdgeOf(panel: IslandRect, monitor: IslandRect): IslandEdge {
  if (panel.width >= panel.height) {
    return panel.y + panel.height / 2 < monitor.y + monitor.height / 2 ? 'top' : 'bottom'
  }
  return panel.x + panel.width / 2 < monitor.x + monitor.width / 2 ? 'left' : 'right'
}

/**
 * Parses an `island:*` control-socket command. Returns null for commands that
 * are not island commands, `{ kind: 'invalid' }` for malformed ones.
 */
export function parseIslandSocketCommand(cmd: string): IslandSocketCommand | null {
  if (!cmd.startsWith('island:')) return null
  const rest = cmd.slice('island:'.length)
  const space = rest.indexOf(' ')
  const verb = space === -1 ? rest : rest.slice(0, space)
  const arg = space === -1 ? '' : rest.slice(space + 1).trim()
  switch (verb) {
    case 'click':
      return { kind: 'click' }
    case 'bye':
      return { kind: 'bye' }
    case 'dismiss':
      return { kind: 'dismiss' }
    case 'fullscreen':
      if (arg === '1' || arg === '0') return { kind: 'fullscreen', fullscreen: arg === '1' }
      return { kind: 'invalid' }
    case 'window': {
      let data: unknown
      try {
        data = JSON.parse(arg)
      } catch {
        return { kind: 'invalid' }
      }
      if (!isRect(data) || data.width <= 0 || data.height <= 0) return { kind: 'invalid' }
      const { x, y, width, height } = data
      return { kind: 'window', rect: { x, y, width, height } }
    }
    case 'anchor': {
      let data: unknown
      try {
        data = JSON.parse(arg)
      } catch {
        return { kind: 'invalid' }
      }
      const a = data as IslandAnchor
      if (!isRect(a) || !isRect(a.monitor) || !EDGES.includes(a.edge)) return { kind: 'invalid' }
      const { x, y, width, height, edge, monitor, panel } = a
      const rect = (r: IslandRect): IslandRect => ({
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      })
      const parsed: IslandAnchor = { x, y, width, height, edge, monitor: rect(monitor) }
      if (isRect(panel)) {
        parsed.panel = rect(panel)
        parsed.edge = panelEdgeOf(parsed.panel, parsed.monitor)
      }
      return { kind: 'anchor', anchor: parsed }
    }
    default:
      return { kind: 'invalid' }
  }
}
