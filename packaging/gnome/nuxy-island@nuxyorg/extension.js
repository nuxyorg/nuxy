// cspell:words vfunc filenamev getenv
// Nuxy Island — GNOME Shell anchor for Nuxy's dynamic island.
//
// This extension draws nothing but an 8×8 dot on the panel. Nuxy renders the
// island itself; we only:
//   1. report where the dot is (and which panel edge it sits on) to Nuxy's
//      control socket — `island:anchor {json}`,
//   2. report dot clicks — `island:click`,
//   3. report fullscreen on the dot's monitor — `island:fullscreen 0|1`,
//   4. place Nuxy's island window next to the dot. Wayland clients cannot
//      position their own windows, so the compositor side has to.

import GLib from 'gi://GLib'
import Gio from 'gi://Gio'
import GObject from 'gi://GObject'
import Clutter from 'gi://Clutter'
import St from 'gi://St'

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js'
import * as Main from 'resource:///org/gnome/shell/ui/main.js'
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js'

import { atPosition, edgeOf, islandPosition } from './placement.js'
import { createPressDetector, isOutsideAll } from './outside-click.js'

/** Must match ISLAND_WINDOW_TITLE in src/electron/island/window.ts. */
const ISLAND_WINDOW_TITLE = 'Nuxy Island'
const HEARTBEAT_SECONDS = 30
const POLL_SECONDS = 3
/** How long a window move may take to land before its frame is reported anyway (< the page's 300 ms wait). */
const PLACE_SETTLE_MS = 200
/** Pointer-button poll while the island is up (catches clicks mutter gives straight to a client). */
const BUTTON_POLL_MS = 50
const BUTTON_MASK =
  Clutter.ModifierType.BUTTON1_MASK |
  Clutter.ModifierType.BUTTON2_MASK |
  Clutter.ModifierType.BUTTON3_MASK
/** One press can arrive from several watchers; ignore repeats within this window. */
const DEDUPE_US = 150_000

const IslandDot = GObject.registerClass(
  class IslandDot extends PanelMenu.Button {
    _init(onActivate, radius) {
      super._init(0.5, 'Nuxy Island', true)
      this.add_style_class_name('nuxy-island-button')
      this._onActivate = onActivate
      this.dot = new St.Widget({
        style_class: 'nuxy-island-dot',
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
        style: `border-radius: ${radius}px;`,
      })
      this.add_child(this.dot)
    }

    vfunc_event(event) {
      const type = event.type()
      if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN) {
        this._onActivate()
        return Clutter.EVENT_STOP
      }
      return Clutter.EVENT_PROPAGATE
    }
  }
)

export default class NuxyIslandExtension extends Extension {
  enable() {
    this._settings = this.getSettings()
    this._lastAnchor = null
    this._lastAnchorJson = null
    this._lastFullscreen = null
    this._lastSentAt = 0
    this._islandWindows = new Map()
    this._displayIds = []
    this._sources = []

    this._addDot()
    this._settingsIds = ['panel-box', 'panel-position', 'dot-radius'].map((key) =>
      this._settings.connect(`changed::${key}`, () => this._addDot())
    )

    this._displayIds.push(
      global.display.connect('window-created', (_d, win) => this._maybeTrack(win)),
      global.display.connect('in-fullscreen-changed', () => this._report()),
      global.display.connect('notify::focus-window', () => this._guardFocus())
    )
    this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._report(true))
    // GNOME's map effect consumes the skip set in _maybeTrack; re-arm it so
    // hiding the island (an unmap on Wayland) does not play the destroy effect,
    // which scales the whole transparent window toward its center and makes
    // the closed accent square fly back as if the island were reopening.
    this._wmMapId = global.window_manager.connect('map', (_wm, actor) => {
      if (this._islandWindows.has(actor.meta_window)) Main.wm.skipNextEffect(actor)
    })

    // Re-announce whenever Nuxy (re)creates its socket.
    this._socketMonitor = Gio.File.new_for_path(this._socketPath()).monitor_file(
      Gio.FileMonitorFlags.NONE,
      null
    )
    this._socketMonitor.connect('changed', (_m, _f, _o, type) => {
      if (type === Gio.FileMonitorEvent.CREATED) this._defer(1000, () => this._report(true))
    })

    this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, POLL_SECONDS, () => {
      this._report()
      return GLib.SOURCE_CONTINUE
    })

    for (const actor of global.get_window_actors()) this._maybeTrack(actor.meta_window)

    this._defer(500, () => this._report(true))
  }

  disable() {
    this._send('island:bye')
    this._unwatchOutsideClicks()
    GLib.source_remove(this._pollId)
    for (const id of this._sources) GLib.source_remove(id)
    for (const id of this._displayIds) global.display.disconnect(id)
    Main.layoutManager.disconnect(this._monitorsId)
    global.window_manager.disconnect(this._wmMapId)
    for (const id of this._settingsIds) this._settings.disconnect(id)
    this._socketMonitor.cancel()
    for (const [win, ids] of this._islandWindows) {
      for (const id of ids) win.disconnect(id)
    }
    this._islandWindows.clear()
    this._indicator?.destroy()
    this._indicator = null
    this._settings = null
    this._socketMonitor = null
    this._sources = []
    this._displayIds = []
  }

  // ── Panel dot ────────────────────────────────────────────────────────────

  _addDot() {
    this._indicator?.destroy()
    this._indicator = new IslandDot(() => {
      this._report(true)
      this._send('island:click')
    }, this._settings.get_int('dot-radius'))
    this._indicator.connect('notify::allocation', () => this._defer(0, () => this._report()))
    const box = this._settings.get_string('panel-box')
    const position = this._settings.get_int('panel-position')
    Main.panel.addToStatusArea(this.uuid, this._indicator, position, box)
    this._defer(200, () => this._report(true))
  }

  _computeAnchor() {
    const dot = this._indicator?.dot
    if (!dot || !dot.get_stage() || !dot.mapped) return null
    const [x, y] = dot.get_transformed_position()
    const [width, height] = dot.get_transformed_size()
    const monitorIndex = Main.layoutManager.findIndexForActor(dot)
    const m = Main.layoutManager.monitors[monitorIndex]
    if (!m || !width || !height) return null
    const rect = {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    }
    const monitor = { x: m.x, y: m.y, width: m.width, height: m.height }
    const panel = this._panelRect(dot)
    return { ...rect, edge: edgeOf(rect, monitor, panel), monitor, panel, monitorIndex }
  }

  /** Bounds of the panel holding the dot: its top-level ancestor under the UI group. */
  _panelRect(dot) {
    let actor = dot
    while (actor.get_parent() && actor.get_parent() !== Main.layoutManager.uiGroup)
      actor = actor.get_parent()
    if (actor === dot || !actor.get_parent()) return undefined
    const [x, y] = actor.get_transformed_position()
    const [width, height] = actor.get_transformed_size()
    if (!width || !height) return undefined
    return {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    }
  }

  /** Sends anchor + fullscreen state when they change (or always with `force`, or on heartbeat). */
  _report(force = false) {
    const anchor = this._computeAnchor()
    if (!anchor) return
    this._lastAnchor = anchor
    const { monitorIndex, ...wire } = anchor
    const json = JSON.stringify(wire)
    const fullscreen = global.display.get_monitor_in_fullscreen(monitorIndex)
    const now = GLib.get_monotonic_time() / 1e6
    const heartbeat = now - this._lastSentAt > HEARTBEAT_SECONDS

    if (force || heartbeat || json !== this._lastAnchorJson) {
      this._send(`island:anchor ${json}`)
      this._lastAnchorJson = json
      this._lastSentAt = now
      for (const win of this._islandWindows.keys()) this._place(win)
    }
    if (force || heartbeat || fullscreen !== this._lastFullscreen) {
      this._send(`island:fullscreen ${fullscreen ? 1 : 0}`)
      this._lastFullscreen = fullscreen
    }
  }

  // ── Nuxy's island window ─────────────────────────────────────────────────

  _maybeTrack(win) {
    if (!this._settings || !win || this._islandWindows.has(win)) return
    if (win.get_title() !== ISLAND_WINDOW_TITLE) {
      // Electron may set the title right after the window is created.
      const id = win.connect('notify::title', () => {
        win.disconnect(id)
        this._maybeTrack(win)
      })
      return
    }
    const actor = win.get_compositor_private()
    if (actor) Main.wm.skipNextEffect(actor)
    // Electron's skipTaskbar is X11-only; on Wayland the compositor has to
    // keep the island out of taskbars (Dash to Panel, window lists, Alt+Tab).
    win.hide_from_window_list?.()
    win.make_above()
    win.stick()
    this._islandWindows.set(win, [
      win.connect('size-changed', () => this._place(win)),
      // A re-shown window needs a fresh report: Nuxy forgets the rect on close.
      win.connect('shown', () => this._place(win, true)),
      win.connect('position-changed', () => this._reportWindow(win)),
      win.connect('unmanaged', () => this._untrack(win)),
    ])
    this._place(win)
    this._defer(0, () => this._place(win))
    this._indicator?.dot.ease({ opacity: 0, duration: 80 })
    this._watchOutsideClicks()
  }

  _untrack(win) {
    const ids = this._islandWindows.get(win)
    if (!ids) return
    for (const id of ids) win.disconnect(id)
    this._islandWindows.delete(win)
    this._lastWindowJson = null
    if (this._islandWindows.size === 0) {
      this._indicator?.dot.ease({ opacity: 255, duration: 60 })
      this._unwatchOutsideClicks()
    }
  }

  // ── Click elsewhere closes the island ────────────────────────────────────
  //
  // Clicks on shell UI (panel, desktop background) arrive as stage captured
  // events; a click on another window moves focus; the event filter also sees
  // clicks inside the already-focused window when the compositor lets it.
  // On Wayland mutter may hand a click inside the focused window straight to
  // the client, so none of those fire: a pointer-button poll (only while the
  // island is up) catches that case.

  _watchOutsideClicks() {
    if (this._outsideIds) return
    // The window that had focus when the island opened. Focus returning to it
    // (see _guardFocus) is not a "click elsewhere".
    const before = global.display.focus_window
    this._focusAtOpen = before && !this._islandWindows.has(before) ? before : this._previousFocus
    this._outsideIds = {
      captured: global.stage.connect('captured-event', (_s, event) => {
        this._onPointerEvent(event)
        return Clutter.EVENT_PROPAGATE
      }),
      focus: global.display.connect('notify::focus-window', () => {
        const focused = global.display.focus_window
        if (focused && !this._islandWindows.has(focused) && focused !== this._focusAtOpen)
          this._send('island:dismiss')
      }),
    }
    try {
      this._outsideIds.filter = Clutter.Event.add_filter(global.stage, (event) => {
        this._onPointerEvent(event)
        return Clutter.EVENT_PROPAGATE
      })
    } catch (e) {
      console.debug(`nuxy-island: no global event filter: ${e.message}`)
    }
    this._pollButtons()
  }

  _pollButtons() {
    const [, , startMods] = global.get_pointer()
    const pressed = createPressDetector(BUTTON_MASK, startMods)
    this._outsideIds.poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BUTTON_POLL_MS, () => {
      const [x, y, mods] = global.get_pointer()
      if (pressed(mods)) this._onOutsidePress(x, y)
      return GLib.SOURCE_CONTINUE
    })
  }

  _unwatchOutsideClicks() {
    const ids = this._outsideIds
    if (!ids) return
    global.stage.disconnect(ids.captured)
    global.display.disconnect(ids.focus)
    if (ids.filter !== undefined) Clutter.Event.remove_filter(ids.filter)
    if (ids.poll !== undefined) GLib.source_remove(ids.poll)
    this._outsideIds = null
    this._focusAtOpen = null
  }

  _onPointerEvent(event) {
    const type = event.type()
    if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.TOUCH_BEGIN) return
    const [x, y] = event.get_coords()
    this._onOutsidePress(x, y)
  }

  /** A press at x/y: dismisses unless it is on the island or the dot (which toggles itself). */
  _onOutsidePress(x, y) {
    const now = GLib.get_monotonic_time()
    // The filter, captured events and the poll can all see the same press.
    if (now - (this._lastOutsideAt ?? 0) < DEDUPE_US) return
    const rects = [...this._islandWindows.keys()].map((win) => win.get_frame_rect())
    const button = this._indicator
    if (button) {
      const [bx, by] = button.get_transformed_position()
      const [bw, bh] = button.get_transformed_size()
      rects.push({ x: bx, y: by, width: bw, height: bh })
    }
    if (!isOutsideAll(x, y, rects)) return
    this._lastOutsideAt = now
    this._send('island:dismiss')
  }

  _place(win, force = false) {
    const anchor = this._lastAnchor ?? this._computeAnchor()
    if (!anchor || !this._islandWindows.has(win)) return
    if (force) this._lastWindowJson = null
    const frame = win.get_frame_rect()
    const target = islandPosition(anchor, { width: frame.width, height: frame.height })
    if (atPosition(frame, target)) {
      this._reportWindow(win)
      return
    }
    win.move_frame(true, target.x, target.y)
    // On Wayland the move may land later (a fresh window is first mapped where
    // mutter puts it, e.g. centered). Reporting the frame now would hand Nuxy
    // that stale spot and the island would open from the wrong corner, so
    // report once the move lands (position-changed), or whatever is there
    // after a moment if the compositor constrained it elsewhere.
    this._defer(PLACE_SETTLE_MS, () => this._reportWindow(win, true))
  }

  /**
   * Tells Nuxy where the window really is, so the page can put the closed pill
   * exactly on the dot even if the compositor adjusted the placement. Until
   * `settled`, only a frame at its target position is reported.
   */
  _reportWindow(win, settled = false) {
    if (!this._islandWindows.has(win)) return
    const r = win.get_frame_rect()
    if (r.width <= 0 || r.height <= 0) return
    if (!settled) {
      const anchor = this._lastAnchor ?? this._computeAnchor()
      if (anchor && !atPosition(r, islandPosition(anchor, r))) return
    }
    const json = JSON.stringify({ x: r.x, y: r.y, width: r.width, height: r.height })
    if (json === this._lastWindowJson) return
    this._lastWindowJson = json
    this._send(`island:window ${json}`)
  }

  /** The island is click-only; never let it keep keyboard focus. */
  _guardFocus() {
    const focused = global.display.focus_window
    if (focused && this._islandWindows.has(focused)) {
      const previous = this._previousFocus
      if (previous && !previous.minimized) previous.activate(global.get_current_time())
      return
    }
    this._previousFocus = focused
  }

  // ── Plumbing ─────────────────────────────────────────────────────────────

  _socketPath() {
    const configured = this._settings.get_string('socket-path')
    if (configured) return configured
    // Same lookup as the app (src/electron/bootstrap/socket-path.ts). Read the
    // variable itself: GLib.get_user_runtime_dir() falls back to the cache dir.
    const runtimeDir = GLib.getenv('XDG_RUNTIME_DIR')
    const dir = runtimeDir && GLib.path_is_absolute(runtimeDir) ? runtimeDir : GLib.get_tmp_dir()
    return GLib.build_filenamev([dir, 'nuxy.sock'])
  }

  _send(message) {
    const client = new Gio.SocketClient()
    const address = Gio.UnixSocketAddress.new(this._socketPath())
    client.connect_async(address, null, (c, res) => {
      let conn
      try {
        conn = c.connect_finish(res)
      } catch {
        return // Nuxy is not running.
      }
      const bytes = new GLib.Bytes(new TextEncoder().encode(message))
      conn.get_output_stream().write_bytes_async(bytes, GLib.PRIORITY_DEFAULT, null, (s, r) => {
        try {
          s.write_bytes_finish(r)
        } catch (e) {
          console.debug(`nuxy-island: write failed: ${e.message}`)
        }
        conn.close_async(GLib.PRIORITY_DEFAULT, null, null)
      })
    })
  }

  _defer(ms, fn) {
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      this._sources = this._sources.filter((s) => s !== id)
      fn()
      return GLib.SOURCE_REMOVE
    })
    this._sources.push(id)
  }
}
