import type { ShellBridgeSnapshot } from '@nuxyorg/core'
import type { OmniInputElement, ShellConfig } from '../types.ts'
import { getZoom } from '../utils/zoom.ts'
import { parseCoordinate, resolveLayoutHeight, resolveLayoutWidth } from '../utils.ts'

export interface SyncControllerCallbacks {
  getContainer: () => HTMLElement | null
  getInput: () => OmniInputElement | null
  getCommandPaletteInput: () => HTMLInputElement | null
  getCfg: () => ShellConfig | null
  getSettings: () => ShellConfig
  getSize: () => { width: number | null; height: number | null }
  getActiveTool: () => string | null
  getSpringHeight: () => number | null
  /** The settled vertical target, or null when there is none to keep. */
  getPlacedY?: () => number | null
  setCfg: (cfg: ShellConfig) => void
  hasDragged: () => boolean
  setHasDragged: (val: boolean) => void
  setDragging: (val: boolean) => void
  animatePosition: (pos: { x: number; y: number }) => void
  setBridge: (snapshot: ShellBridgeSnapshot) => void
  getEmptyBridge: () => ShellBridgeSnapshot
  resetTool: () => void
  /** Runs synchronously on `window:show`, before the deferred recenter. */
  onWindowShow?: () => void
  closeCommandPalette: () => void
  clearProviderStates: () => void
  syncProviders: () => void
  recompute: () => void
  returnToShell: () => void
  applySettings: (s: ShellConfig) => void
  ensureShellFocus: () => void
}

export class SyncController {
  private cleanups: Array<() => void> = []
  private _positionRetryTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly callbacks: SyncControllerCallbacks) {}

  bindBridge(): void {
    const shell = window.core?.shell
    if (!shell) return

    const sync = () => {
      this.callbacks.setBridge(shell.getSnapshot() ?? this.callbacks.getEmptyBridge())
    }
    sync()
    const off = shell.subscribe(sync)
    this.cleanups.push(off)
  }

  bindSync(): void {
    let lastZoom = document.documentElement.style.zoom || '100%'

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.attributeName === 'style') {
          const currentZoom = document.documentElement.style.zoom || '100%'
          if (currentZoom !== lastZoom) {
            lastZoom = currentZoom
            this.callbacks.setHasDragged(false)
            setTimeout(() => this.updatePosition(true), 10)
          }
        }
      }
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    this.cleanups.push(() => observer.disconnect())

    const onReset = () => {
      if (window.core?.shell?.isShellResetPaused?.()) return
      this.callbacks.resetTool()
      this.callbacks.closeCommandPalette()
      this.callbacks.clearProviderStates()
      this.callbacks.setHasDragged(false)
      this.callbacks.setDragging(false)
      requestAnimationFrame(() => this.updatePosition(true))
      window.core?.shell?.resetToolState()
      this.callbacks.syncProviders()
      this.callbacks.recompute()
      this.callbacks.ensureShellFocus()
    }

    const onFocus = () => {
      this.callbacks.ensureShellFocus()
    }

    const handleSettingsUpdate = (detail: Record<string, unknown>) => {
      if (detail) {
        this.callbacks.applySettings(detail as ShellConfig)
        const cfg = this.callbacks.getCfg()
        if (cfg) this.callbacks.setCfg({ ...cfg, ...(detail as ShellConfig) })
        setTimeout(() => this.updatePosition(true), 0)
      }
    }

    const onResize = () => this.updatePosition(false)

    const onWindowShow = () => {
      this.callbacks.onWindowShow?.()
      requestAnimationFrame(() => this.updatePosition(true))
    }

    const offShellReset = window.core?.events?.on('shell-reset', onReset)
    const offWindowShow = window.core?.window?.onShow?.(onWindowShow)
    window.addEventListener('focus', onFocus)
    window.addEventListener('resize', onResize)
    const offSettings = window.core?.events?.on('settings-updated', handleSettingsUpdate)

    // Overlay may already be fullscreen before shell mounts; recenter once listeners are ready.
    requestAnimationFrame(() => this.updatePosition(true))

    this.cleanups.push(() => {
      offShellReset?.()
      offWindowShow?.()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('resize', onResize)
      offSettings?.()
    })

    const shell = window.core?.shell
    if (shell) {
      const offReturn = shell.bindReturnToShell(() => this.callbacks.returnToShell())
      this.cleanups.push(offReturn)
    }
  }

  /**
   * With `keepY`, only the horizontal place follows (e.g. a width re-fit): the height
   * at that moment may be a transient one (results still loading), and centering on it
   * would make the window jump down and then grow off its place.
   */
  updatePosition(
    force = false,
    heightOverride?: number,
    widthOverride?: number,
    opts: { keepY?: boolean } = {}
  ): void {
    const cfg = this.callbacks.getCfg() ?? this.callbacks.getSettings()
    const container = this.callbacks.getContainer()
    if (!cfg?.windowPosition || !container) {
      if (!container && force) this._schedulePositionRetry(true)
      return
    }
    if (!force && this.callbacks.hasDragged()) return
    const parts = cfg.windowPosition.split(/[\s,]+/)
    const { width: manualWidth, height: manualHeight } = this.callbacks.getSize()
    const winWidth = resolveLayoutWidth(container, cfg, manualWidth, widthOverride)
    const winHeight = resolveLayoutHeight(container, cfg, {
      manualHeight,
      heightOverride,
      springHeight: this.callbacks.getSpringHeight(),
      activeTool: this.callbacks.getActiveTool() !== null,
    })
    const zoom = getZoom()
    const dw = window.innerWidth / zoom
    const dh = window.innerHeight / zoom
    const keptY = opts.keepY ? (this.callbacks.getPlacedY?.() ?? null) : null
    this.callbacks.animatePosition({
      x: parseCoordinate(parts[0], dw, winWidth),
      y: keptY ?? parseCoordinate(parts.length >= 2 ? parts[1] : '', dh, winHeight),
    })
  }

  destroy(): void {
    if (this._positionRetryTimer !== null) {
      clearTimeout(this._positionRetryTimer)
      this._positionRetryTimer = null
    }
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
  }

  private _schedulePositionRetry(force: boolean): void {
    if (this._positionRetryTimer !== null) return
    this._positionRetryTimer = setTimeout(() => {
      this._positionRetryTimer = null
      this.updatePosition(force)
    }, 16)
  }
}
