/**
 * Dynamic-island contract shared by the worker proxy (`core.island`) and the
 * main-process island service (`src/electron/island/`).
 *
 * The island is a small kernel-owned surface that grows out of a panel anchor
 * (the `nuxy-island` GNOME Shell extension's dot). Any extension can ask for it;
 * the kernel shows one activity at a time by priority, hides everything while
 * the anchor's monitor is fullscreen and replays deferred activities after.
 *
 * Requires the `island` manifest permission.
 */

export type IslandPriority = 'low' | 'normal' | 'high' | 'urgent'

export interface IslandAction {
  /** Stable id reported back in `IslandEvent.action`. `[A-Za-z0-9_.:-]`. */
  id: string
  /** Button label (already localized by the extension). */
  label: string
}

export interface IslandOptions {
  /** Main line. */
  title: string
  /** Secondary line. */
  body?: string
  /** Icon name from the active icon pack, e.g. `'alarm'`. */
  icon?: string
  /**
   * Higher priority interrupts what is on screen; equal priority — the newest
   * wins; lower priority waits its turn. Default `'normal'`.
   */
  priority?: IslandPriority
  /** How long the island stays open, in ms. Default 6000, clamped to 1500–60000. */
  duration?: number
  /** Up to 2 buttons. Pressing one does NOT open the tool. */
  actions?: IslandAction[]
  /** Replace key: same tag from the same extension replaces the previous activity. */
  tag?: string
  /**
   * What a click on the island does. Default `true`: open the calling
   * extension's tool. A string opens the tool with that deeplink path/query.
   * `false` only reports the click to the backend.
   */
  openTool?: boolean | string
  /**
   * Sound played (unless GNOME Do Not Disturb is on): a GNOME alarm sound
   * (`'glass-bell'`, `'sparkling'`, … from GNOME Clocks) or a freedesktop
   * sound theme name. Played when the activity appears, e.g.
   * `'alarm-clock-elapsed'`. Played once, when it is actually shown.
   */
  sound?: string
}

export interface IslandShowResult {
  /** Kernel-assigned id; matches `IslandEvent.id` and `core.island.dismiss(id)`. */
  id: string
  /**
   * `false` when no island anchor is connected (e.g. the GNOME extension is not
   * installed). Nothing is shown then — fall back to `core.notifications`.
   */
  available: boolean
}

/**
 * Persistent, glanceable state an extension keeps on the island (one per
 * extension), e.g. the next reminder. Shown in the overview that opens when the
 * user clicks the panel dot while nothing else is on screen.
 */
export interface IslandStatus {
  title: string
  body?: string
  /** Icon name from the active icon pack. */
  icon?: string
  /** Epoch ms; the overview shows a live countdown to it. */
  endsAt?: number
  /** What clicking the row opens (like `IslandOptions.openTool`). Default `true`. */
  openTool?: boolean | string
}

/** One timed word of a live line. `start` / `end` are ms on the live clock. */
export interface IslandLiveWord {
  text: string
  start: number
  end: number
}

/**
 * Clock the island page runs the word fill on, without a message per frame:
 * `t = elapsed + (Date.now() - at) * rate`. Send `rate: 0` while paused.
 */
export interface IslandLiveClock {
  /** ms on the live clock at `at`. */
  elapsed: number
  /** Epoch ms. */
  at: number
  /** 1 = real time, 0 = frozen. Clamped to 0–4. */
  rate: number
}

/** A button on the live activity; with an `icon` it is drawn icon-only. */
export interface IslandLiveAction extends IslandAction {
  /** Icon name from the active icon pack. */
  icon?: string
}

/**
 * A persistent, single-line activity an extension keeps on the island (one per
 * extension), e.g. the current lyric line. It stays until cleared with
 * `core.island.setLive(null)`, updates in place without re-opening, and steps
 * aside while a `show()` activity is on screen. It starts folded into the panel
 * dot (a new live activity never pops the island open); a dot click unfolds it
 * and the next one folds it again. Folding never holds back `show()`
 * activities: something the user must see now (a reminder) belongs in `show()`.
 * Interaction arrives on `onAction` with `id: ISLAND_LIVE_ID`.
 */
export interface IslandLive {
  /**
   * The line; also the fallback when `words` is missing. May be empty when
   * `title` is set (the card then shows only its header).
   */
  text: string
  /**
   * Media-card header above the line (e.g. track title). With a title the
   * island shows two rows: artwork + title/subtitle + buttons, then the line.
   */
  title?: string
  /** Second header line (e.g. artist). */
  subtitle?: string
  /**
   * Square artwork as a small `data:image/png|jpeg;base64,…` URL (max 64 KB),
   * e.g. from `core.media.getArtwork()`.
   */
  artwork?: string
  /**
   * Word-by-word fill (karaoke): each word goes from the dim to the highlight
   * color between its `start` and `end` on `clock`. Max 64 words.
   */
  words?: IslandLiveWord[]
  /** Required for the fill to move; without it every word is drawn by `start <= 0`. */
  clock?: IslandLiveClock
  /** Icon name from the active icon pack. */
  icon?: string
  /**
   * Page dots next to the artwork when the user can scroll through several
   * items (e.g. players); `index` is 0-based, `count` 2–9 shows dots.
   */
  pager?: { index: number; count: number }
  /** Up to 3 buttons. They never open the tool. */
  actions?: IslandLiveAction[]
  /** What a click on the line does. Default `false`: only report it (`clicked: true`). */
  openTool?: boolean | string
}

/** `IslandEvent.id` of interactions with the caller's live activity. */
export const ISLAND_LIVE_ID = 'live'

/** Delivered to `core.island.onAction` listeners when the user interacts. */
export interface IslandEvent {
  id: string
  tag?: string
  /** Island body clicked. */
  clicked?: true
  /** Id of the pressed action button. */
  action?: string
  /** Mouse wheel over a live activity: 1 = down/next, -1 = up/previous. */
  scroll?: 1 | -1
}

/** Host → worker event message type carrying an `IslandEvent`. */
export const ISLAND_EVENT_TYPE = 'island:event' as const
