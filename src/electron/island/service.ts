import { randomUUID } from 'crypto'
import { ISLAND_EVENT_TYPE, ISLAND_LIVE_ID, kernelLogger } from '@nuxyorg/core'
import type { IslandEvent, IslandOptions, IslandShowResult, IslandStatus } from '@nuxyorg/core'
import { activeWorkers, workerExitListeners } from '../spawn/active-workers.js'
import { handleDeeplinkUrl } from '../deeplink/dispatch.js'
import { openToolUrl } from '../notifications/notifier.js'
import { getIcon } from '../icons/registry.js'
import { getConfig } from '../config/nuxyconfig.js'
import { loadTheme } from '../themes/install.js'
import { getDefaultThemeName } from '../themes/extension-themes.js'
import { IslandQueue, type IslandEntry } from './queue.js'
import {
  parseIslandSocketCommand,
  type IslandAnchor,
  type IslandRect,
  type NormalizedIslandLive,
} from './validate.js'
import { pageLayout } from './geometry.js'
import { playThemeSound } from '../sound/play.js'
import { renderIslandWindow, repositionIslandWindow, type IslandView } from './window.js'

const log = kernelLogger.child('Island')

let queue = new IslandQueue()
let anchor: IslandAnchor | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let shownId: string | null = null
/** Where the compositor actually put the island window (GNOME extension report). */
let windowRect: IslandRect | null = null
/** extId → status row for the dot-click overview (insertion order = display order). */
const statuses = new Map<string, IslandStatus>()
/** extId → live activity; the last entry (most recently started) is the one shown. */
const lives = new Map<string, NormalizedIslandLive>()
/**
 * Live activities sit folded in the dot until the user clicks it, so a new
 * player (music, a video in a browser tab, …) never pops the island open by
 * itself. A dot click toggles; clearing every live activity folds again.
 */
let liveCollapsed = true
/** Entries whose sound already played (a re-render or an interruption must not replay it). */
let sounded = new WeakSet<IslandEntry>()

/** Queue id of the kernel-owned overview entry. */
export const OVERVIEW_ID = 'overview'
const LIVE_PREFIX = 'live:'
const OVERVIEW_DURATION = 8000

function iconDataUrl(name: string | undefined): string | undefined {
  if (!name) return undefined
  const svg = getIcon(name)
  return svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : undefined
}

/** Mirrors `resolveFontFamily` in packages/extension-sdk/src/ui-font.ts (renderer-only module). */
function fontStack(font: string): string {
  if (font === 'system')
    return `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`
  if (font === 'monospace') return 'monospace'
  if (font.includes(',') || font.includes("'") || font.includes('"')) return font
  return `'${font}', sans-serif`
}

/** Active Nuxy theme (same resolution as the renderer bootstrap), flattened to CSS var names. */
function themeVars(): Record<string, string> {
  try {
    const cfg = getConfig()
    const { colors, tokens } = loadTheme(cfg.theme || getDefaultThemeName() || 'dark')
    const vars: Record<string, string> = { ...colors, ...tokens }
    if (cfg.font) vars['font-sans'] = fontStack(cfg.font)
    return vars
  } catch (err) {
    log.warn('Island: failed to load theme', err)
    return {}
  }
}

/** Config `animations` for the island page (page ∩ OS → `data-animations`). */
function animationsConfig(): 'full' | 'reduced' | 'off' {
  try {
    const a = getConfig().animations
    return a === 'reduced' || a === 'off' ? a : 'full'
  } catch {
    return 'full'
  }
}

/** The live activity to show when the queue is empty, if any. */
function currentLive(): [string, NormalizedIslandLive] | null {
  if (!anchor || queue.isSuppressed || liveCollapsed || lives.size === 0) return null
  return [...lives].at(-1) ?? null
}

function liveView(extId: string, live: NormalizedIslandLive, a: IslandAnchor): IslandView {
  return {
    id: LIVE_PREFIX + extId,
    live: true,
    text: live.text,
    ...(live.title ? { title: live.title } : {}),
    ...(live.subtitle ? { subtitle: live.subtitle } : {}),
    ...(live.artwork ? { artwork: live.artwork } : {}),
    ...(live.pager ? { pager: live.pager } : {}),
    ...(live.words ? { words: live.words } : {}),
    ...(live.clock ? { clock: live.clock } : {}),
    icon: iconDataUrl(live.icon),
    actions: live.actions.map((act) => ({
      id: act.id,
      label: act.label,
      ...(act.icon ? { icon: iconDataUrl(act.icon) } : {}),
    })),
    edge: a.edge,
    layout: pageLayout(a, windowRect),
    theme: themeVars(),
    animations: animationsConfig(),
  }
}

function toView(e: IslandEntry, a: IslandAnchor): IslandView {
  const layout = pageLayout(a, windowRect)
  return {
    ...baseView(e, a),
    layout,
    theme: themeVars(),
    animations: animationsConfig(),
  } as IslandView
}

type WithoutTheme<T> = T extends unknown ? Omit<T, 'theme' | 'layout'> : never

function baseView(e: IslandEntry, a: IslandAnchor): WithoutTheme<IslandView> {
  if (e.id === OVERVIEW_ID) {
    return {
      id: OVERVIEW_ID,
      edge: a.edge,
      items: [...statuses].map(([extId, st]) => ({
        extId,
        title: st.title,
        body: st.body,
        icon: iconDataUrl(st.icon),
        endsAt: st.endsAt,
      })),
    }
  }
  return {
    id: e.id,
    title: e.title,
    body: e.body,
    icon: iconDataUrl(e.icon),
    actions: e.actions,
    edge: a.edge,
  }
}

/** Re-evaluates the queue, pushes the result to the window and re-arms the expiry timer. */
function refresh(): void {
  if (timer) clearTimeout(timer)
  timer = null
  const current = anchor ? queue.update(Date.now()) : null
  const live = current ? null : currentLive()
  const nextId = current?.id ?? (live ? LIVE_PREFIX + live[0] : null)
  if (!nextId) windowRect = null
  if (nextId !== shownId || current || live) {
    shownId = nextId
    const view =
      current && anchor
        ? toView(current, anchor)
        : live && anchor
          ? liveView(live[0], live[1], anchor)
          : null
    renderIslandWindow(view, anchor, onInteract)
  }
  if (current?.sound && !sounded.has(current)) {
    sounded.add(current)
    void playThemeSound(current.sound, current.extId)
  }
  const deadline = queue.nextDeadline()
  if (deadline !== null) {
    timer = setTimeout(refresh, Math.max(0, deadline - Date.now()))
  }
}

function postToWorker(extId: string, event: IslandEvent): void {
  const worker = activeWorkers.get(extId)
  if (!worker) {
    log.warn(`Island event for "${extId}" dropped: worker not running`)
    return
  }
  worker.postMessage({ kind: 'event', type: ISLAND_EVENT_TYPE, event })
}

/** Closes whatever is on screen without reporting it (click elsewhere). */
function dismissShown(): void {
  if (queue.update(Date.now())) {
    queue.dismissCurrent()
    refresh()
  }
}

function onInteract(payload: {
  id: string
  action?: string
  scroll?: 1 | -1
  dismiss?: true
}): void {
  if (payload.dismiss) {
    dismissShown()
    return
  }
  const current = queue.update(Date.now())
  if (!current) {
    onLiveInteract(payload)
    return
  }
  if (current.id !== payload.id || payload.scroll !== undefined) return
  if (current.id === OVERVIEW_ID) {
    const status = payload.action ? statuses.get(payload.action) : undefined
    if (status) {
      const url = openToolUrl(payload.action!, status.openTool ?? true)
      if (url) handleDeeplinkUrl(url, 'internal')
    }
    queue.dismissCurrent()
    refresh()
    return
  }
  const base: IslandEvent = { id: current.id }
  if (current.tag !== undefined) base.tag = current.tag
  if (payload.action !== undefined) {
    if (!current.actions.some((a) => a.id === payload.action)) return
    postToWorker(current.extId, { ...base, action: payload.action })
  } else {
    postToWorker(current.extId, { ...base, clicked: true })
    const url = openToolUrl(current.extId, current.openTool)
    if (url) handleDeeplinkUrl(url, 'internal')
  }
  queue.dismissCurrent()
  queue.forgetLast(current.id)
  refresh()
}

function onLiveInteract(payload: { id: string; action?: string; scroll?: 1 | -1 }): void {
  const shown = currentLive()
  if (!shown || payload.id !== LIVE_PREFIX + shown[0]) return
  const [extId, live] = shown
  if (payload.scroll !== undefined) {
    postToWorker(extId, { id: ISLAND_LIVE_ID, scroll: payload.scroll })
    return
  }
  if (payload.action !== undefined) {
    if (!live.actions.some((a) => a.id === payload.action)) return
    postToWorker(extId, { id: ISLAND_LIVE_ID, action: payload.action })
    return
  }
  postToWorker(extId, { id: ISLAND_LIVE_ID, clicked: true })
  const url = openToolUrl(extId, live.openTool)
  if (url) handleDeeplinkUrl(url, 'internal')
}

/** `core.island.show` — queues an activity. Nothing is shown without a connected anchor. */
export function showIsland(extId: string, opts: IslandOptions): IslandShowResult {
  const id = randomUUID()
  if (!anchor) return { id, available: false }
  queue.add(
    {
      id,
      extId,
      title: opts.title,
      body: opts.body,
      icon: opts.icon,
      tag: opts.tag,
      priority: opts.priority ?? 'normal',
      duration: opts.duration ?? 6000,
      actions: opts.actions ?? [],
      openTool: opts.openTool ?? true,
      ...(opts.sound ? { sound: opts.sound } : {}),
    },
    Date.now()
  )
  log.info(`Island activity from ${extId} (${opts.priority ?? 'normal'})`)
  refresh()
  return { id, available: true }
}

/** `core.island.dismiss` — removes an activity owned by `extId` (on screen or queued). */
export function dismissIsland(extId: string, id: string): void {
  if (queue.remove(id, extId)) refresh()
}

/** `core.island.setStatus` — sets or clears (`null`) the caller's overview row. */
export function setIslandStatus(extId: string, status: IslandStatus | null): void {
  if (status) statuses.set(extId, status)
  else statuses.delete(extId)
  if (shownId === OVERVIEW_ID) refresh()
}

/**
 * `core.island.setLive` — sets or clears (`null`) the caller's persistent live
 * activity. Kept without an anchor too; it appears once one connects.
 */
export function setIslandLive(
  extId: string,
  live: NormalizedIslandLive | null
): { available: boolean } {
  if (live) lives.set(extId, live)
  else if (!lives.delete(extId)) return { available: !!anchor }
  if (lives.size === 0) liveCollapsed = true
  refresh()
  return { available: !!anchor }
}

workerExitListeners.add((extId) => {
  if (!lives.delete(extId)) return
  if (lives.size === 0) liveCollapsed = true
  refresh()
})

function openOverview(now: number): void {
  queue.add(
    {
      id: OVERVIEW_ID,
      extId: '',
      title: '',
      priority: 'low',
      duration: OVERVIEW_DURATION,
      actions: [],
      openTool: false,
    },
    now
  )
}

/**
 * Handles `island:*` commands from the control socket (sent by the GNOME
 * extension). Returns false for anything that is not an island command.
 */
export function handleIslandSocketCommand(cmd: string): boolean {
  const parsed = parseIslandSocketCommand(cmd)
  if (!parsed) return false
  switch (parsed.kind) {
    case 'anchor': {
      const first = !anchor
      if (first) log.info('Island anchor connected', parsed.anchor)
      anchor = parsed.anchor
      log.silly('Anchor updated', JSON.stringify(anchor))
      repositionIslandWindow(anchor)
      if (first && lives.size) refresh()
      break
    }
    case 'window':
      log.silly('Island window rect', parsed.rect)
      windowRect = parsed.rect
      if (shownId) refresh()
      break
    case 'fullscreen':
      queue.setSuppressed(parsed.fullscreen)
      refresh()
      break
    case 'click': {
      // Dot click: close what is open; a live activity folds into the dot and
      // the next click unfolds it; with nothing at all, show the overview.
      const now = Date.now()
      if (queue.update(now)) queue.dismissCurrent()
      else if (lives.size && !liveCollapsed) liveCollapsed = true
      else if (lives.size) liveCollapsed = false
      else openOverview(now)
      refresh()
      break
    }
    case 'dismiss':
      dismissShown()
      break
    case 'bye':
      log.info('Island anchor disconnected')
      anchor = null
      queue = new IslandQueue()
      refresh()
      break
    case 'invalid':
      log.warn(`Ignoring malformed island command: ${cmd.slice(0, 80)}`)
      break
  }
  return true
}

export function resetIslandForTests(): void {
  if (timer) clearTimeout(timer)
  timer = null
  queue = new IslandQueue()
  anchor = null
  shownId = null
  windowRect = null
  statuses.clear()
  lives.clear()
  liveCollapsed = true
  sounded = new WeakSet()
}
