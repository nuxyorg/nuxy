import type { ShellAction } from '@nuxyorg/core'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  canScrollOverflow,
  detailScrollStep,
  smoothScrollDetailBy,
  stopDetailScroll,
  type DetailScrollMode,
} from './detail-scroll.ts'

export interface DetailPanelOptions {
  /** Focus lives in the controller's store so renders and tests can read it. */
  isFocused: () => boolean
  setFocused: (focused: boolean) => void
  /** Called when the status bar must be rebuilt (overflow or focus changed). */
  refresh: () => void
}

export interface DetailPanelLabels {
  scroll: string
  focus: string
  back: string
  /** Omnibar breadcrumb while the panel has focus (Esc returns to the list), e.g. the row name. */
  breadcrumb: string[]
}

/**
 * The right panel of a two-panel tool, driven from the keyboard.
 *
 * `focusable` mode: Enter / → move focus into the panel (only while it
 * overflows), ↑↓ then scroll it, ← / Esc return to the list.
 * Without it (no list on the left), ↑↓ scroll the panel directly.
 */
export class DetailPanel {
  private el: HTMLElement | null = null
  private scrollable = false

  constructor(private readonly opts: DetailPanelOptions) {}

  /** Lit `ref` on the right slot — the element that actually scrolls. */
  setEl(el: HTMLElement | null): void {
    if (this.el === el) return
    this.el = el
    this.sync(true)
  }

  canScroll(): boolean {
    return !!this.el && canScrollOverflow(this.el)
  }

  /**
   * Re-measure after a render or resize. Focus only makes sense on a panel
   * that scrolls, so losing the overflow hands the keys back to the list.
   */
  sync(force = false): void {
    const scrollable = this.canScroll()
    if (!scrollable && this.opts.isFocused()) {
      this.opts.setFocused(false)
      force = true
    }
    if (!force && scrollable === this.scrollable) return
    this.scrollable = scrollable
    this.opts.refresh()
  }

  focus(): void {
    if (!this.canScroll() || this.opts.isFocused()) return
    this.opts.setFocused(true)
    this.opts.refresh()
  }

  blur(): void {
    if (!this.opts.isFocused()) return
    this.opts.setFocused(false)
    this.opts.refresh()
  }

  scroll(direction: -1 | 1, mode: DetailScrollMode = 'line'): void {
    const el = this.el
    if (!el || !canScrollOverflow(el)) return
    // One rAF chase: key-repeat extends the target instead of stacking smooth scrolls.
    smoothScrollDetailBy(el, direction * detailScrollStep(el.clientHeight, mode))
  }

  /** The content changed (another row): drop focus and start from the top. */
  reset(): void {
    stopDetailScroll()
    if (this.el) this.el.scrollTop = 0
    if (this.opts.isFocused()) this.opts.setFocused(false)
  }

  /**
   * Calls `reset()` whenever `key(state)` changes — another row, query or
   * section — so no controller has to remember it at every `selectedIndex`
   * write. Returns the unsubscribe function (push it into `cleanups`).
   */
  follow<S>(
    store: { getState: () => S; subscribe: (listener: () => void) => () => unknown },
    key: (state: S) => unknown
  ): () => void {
    let prev = key(store.getState())
    const off = store.subscribe(() => {
      const next = key(store.getState())
      if (Object.is(next, prev)) return
      prev = next
      const wasFocused = this.opts.isFocused()
      this.reset()
      if (wasFocused) this.opts.refresh()
    })
    return () => void off()
  }

  destroy(): void {
    stopDetailScroll()
    this.el = null
  }

  actions(
    prefix: string,
    labels: DetailPanelLabels,
    {
      focusable,
      enabled = () => true,
      enterFocuses = true,
    }: {
      focusable: boolean
      enabled?: () => boolean
      /** False when Enter already acts on the row (e.g. opens a folder): only → focuses. */
      enterFocuses?: boolean
    }
  ): ShellAction[] {
    const scrollKeys = () => enabled() && this.canScroll() && (!focusable || this.opts.isFocused())
    const canFocus = () => enabled() && !this.opts.isFocused() && this.canScroll()
    const actions: ShellAction[] = [
      pairedKeyAction({
        id: `${prefix}-scroll`,
        label: labels.scroll,
        allowRepeat: true,
        activeOn: scrollKeys,
        negative: () => this.scroll(-1, 'line'),
        positive: () => this.scroll(1, 'line'),
      }),
    ]
    if (!focusable) return actions
    const focusByEnter: ShellAction[] = enterFocuses
      ? [
          {
            id: `${prefix}-focus-detail`,
            key: 'Enter',
            label: labels.focus,
            hint: ['↵', '→'],
            activeOn: canFocus,
            handler: () => this.focus(),
          },
        ]
      : []
    return [
      ...actions,
      ...focusByEnter,
      {
        id: `${prefix}-focus-detail-arrow`,
        key: 'ArrowRight',
        label: enterFocuses ? '' : labels.focus,
        ...(enterFocuses ? {} : { hint: '→' }),
        activeOn: canFocus,
        handler: () => this.focus(),
      },
      {
        id: `${prefix}-blur-detail`,
        key: 'ArrowLeft',
        label: labels.back,
        hint: ['←', 'Esc'],
        activeOn: () => this.opts.isFocused(),
        handler: () => this.blur(),
      },
      {
        id: `${prefix}-escape`,
        key: 'Escape',
        label: '',
        breadcrumb: labels.breadcrumb,
        activeOn: () => this.opts.isFocused(),
        handler: () => this.blur(),
      },
    ]
  }
}

/**
 * Element side: bind with `${ref(binding.bind)}` on the right slot, call
 * `schedule()` from `updated()` and `destroy()` on disconnect. Child elements
 * (properties panels) render after the host, so measuring waits one frame.
 */
export class DetailPanelBinding {
  private observer: ResizeObserver | null = null
  private frame: number | null = null

  constructor(private readonly panel: () => DetailPanel | null | undefined) {}

  bind = (el: Element | undefined): void => {
    const node = (el as HTMLElement | undefined) ?? null
    this.observer?.disconnect()
    this.observer = null
    this.panel()?.setEl(node)
    if (node && typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.panel()?.sync())
      this.observer.observe(node)
    }
  }

  schedule(): void {
    if (this.frame !== null || typeof requestAnimationFrame === 'undefined') return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.panel()?.sync()
    })
  }

  destroy(): void {
    this.observer?.disconnect()
    this.observer = null
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
  }
}
