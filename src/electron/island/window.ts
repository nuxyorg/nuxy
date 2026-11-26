// cspell:words fullscreenable
import { app, BrowserWindow, ipcMain, type IpcMainEvent } from 'electron'
import type { IslandAction, IslandLiveClock, IslandLiveWord } from '@nuxyorg/core'
import { kernelLogger } from '@nuxyorg/core'
import { resolvePreloadScriptPath } from '../window/preload-path.js'
import { ISLAND_IPC, type IslandStateMessage } from '../bootstrap/island-bridge.js'
import { ISLAND_PAGE_HTML } from './page.js'
import { islandLayout, islandWindowSize, type IslandPageLayout } from './geometry.js'
import { parseIslandInteract } from './validate.js'
import type { IslandAnchor, IslandEdge } from './validate.js'

const log = kernelLogger.child('IslandWindow')

/** Config `animations` value — the page resolves effective mode with OS reduced-motion. */
export type IslandAnimationsConfig = 'full' | 'reduced' | 'off'

/** What the island page renders. `icon` is a `data:image/svg+xml` URL. */
export interface IslandActivityView {
  id: string
  title: string
  body?: string
  icon?: string
  actions: IslandAction[]
  edge: IslandEdge
  layout: IslandPageLayout
  /** Active theme colors + tokens (CSS var names without `--`). */
  theme: Record<string, string>
  /** From nuxyconfig `animations` (default full). */
  animations?: IslandAnimationsConfig
}

/** One extension's status row in the dot-click overview. */
export interface IslandOverviewItem {
  extId: string
  title: string
  body?: string
  icon?: string
  endsAt?: number
}

/** The dot-click overview (`id: 'overview'`); no items = clock. */
export interface IslandOverviewView {
  id: 'overview'
  items: IslandOverviewItem[]
  edge: IslandEdge
  layout: IslandPageLayout
  theme: Record<string, string>
  animations?: IslandAnimationsConfig
}

/** A persistent single-line live activity (`id: 'live:<extId>'`). */
export interface IslandLiveView {
  id: string
  live: true
  text: string
  title?: string
  subtitle?: string
  /** Validated `data:image/png|jpeg;base64` URL. */
  artwork?: string
  words?: IslandLiveWord[]
  clock?: IslandLiveClock
  icon?: string
  pager?: { index: number; count: number }
  /** `icon` is a `data:image/svg+xml` URL when it resolved. */
  actions: Array<IslandAction & { icon?: string }>
  edge: IslandEdge
  layout: IslandPageLayout
  theme: Record<string, string>
  animations?: IslandAnimationsConfig
}

export type IslandView = IslandActivityView | IslandOverviewView | IslandLiveView

/** The GNOME extension finds (and places) the window by this title. */
export const ISLAND_WINDOW_TITLE = 'Nuxy Island'

type InteractHandler = (payload: {
  id: string
  action?: string
  scroll?: 1 | -1
  dismiss?: true
}) => void

let win: BrowserWindow | null = null
let pageReady = false
let gen = 0
let latest: IslandStateMessage | null = null
let onInteract: InteractHandler | null = null
let ipcRegistered = false

const fromIsland = (e: IpcMainEvent): boolean =>
  !!win && !win.isDestroyed() && e.sender === win.webContents

function send(msg: IslandStateMessage): void {
  latest = msg
  if (pageReady && win && !win.isDestroyed()) win.webContents.send(ISLAND_IPC.STATE, msg)
}

function registerIpc(): void {
  if (ipcRegistered) return
  ipcRegistered = true
  ipcMain.on(ISLAND_IPC.READY, (e) => {
    if (!fromIsland(e)) return
    pageReady = true
    if (latest) win!.webContents.send(ISLAND_IPC.STATE, latest)
  })
  ipcMain.on(ISLAND_IPC.INTERACT, (e, payload: unknown) => {
    if (!fromIsland(e)) return
    const p = parseIslandInteract(payload)
    if (p) onInteract?.(p)
  })
  ipcMain.on(ISLAND_IPC.DISMISS, (e) => {
    if (!fromIsland(e)) return
    onInteract?.({ id: '', dismiss: true })
  })
  ipcMain.on(ISLAND_IPC.CLOSED, (e, closedGen: unknown) => {
    if (!fromIsland(e)) return
    const hide = closedGen === gen && latest?.view === null
    log.silly(`closed gen=${String(closedGen)} current=${gen} → ${hide ? 'hide' : 'keep'}`)
    if (hide) win!.hide()
  })
}

function ensureWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) return win
  registerIpc()
  pageReady = false
  win = new BrowserWindow({
    ...islandWindowSize('bottom'),
    title: ISLAND_WINDOW_TITLE,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      preload: resolvePreloadScriptPath(app.getAppPath()),
    },
  })
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => {
    win = null
    pageReady = false
  })
  void win
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ISLAND_PAGE_HTML)}`)
    .catch((err) => log.error('Failed to load island page', err))
  return win
}

/**
 * Shows `view` (springing out of the dot) or, with `null`, animates the island
 * closed and hides the window once the page reports the animation finished.
 */
export function renderIslandWindow(
  view: IslandView | null,
  anchor: IslandAnchor | null,
  handler: InteractHandler
): void {
  onInteract = handler
  if (!view) {
    if (!win || win.isDestroyed() || !win.isVisible()) {
      latest = null
      return
    }
    send({ gen: ++gen, view: null })
    log.silly(`render close gen=${gen}`)
    return
  }
  const w = ensureWindow()
  if (anchor) w.setBounds(islandLayout(anchor).bounds)
  send({ gen: ++gen, view })
  const visible = w.isVisible()
  log.silly(
    `render ${view.id} gen=${gen} ready=${pageReady} visible=${visible} layout=${JSON.stringify(view.layout)}`
  )
  if (!visible) w.showInactive()
}

/** Follows the anchor when the panel dot moves (X11; on Wayland the GNOME extension places it). */
export function repositionIslandWindow(anchor: IslandAnchor): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  win.setBounds(islandLayout(anchor).bounds)
}
