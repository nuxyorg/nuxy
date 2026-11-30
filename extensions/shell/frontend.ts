import {
  LitElement,
  html,
  nothing,
  customElement,
  css,
  query as queryDecorator,
  ref,
  createRef,
  type TemplateResult,
} from '@nuxyorg/core'
import { ShellController } from './controller.ts'
import { toInlineStyle } from './utils.ts'
import './nuxy-shell.ts'
import './nuxy-portal-host.ts'
import './nuxy-shell-resize-handles.ts'
import './nuxy-shell-omni-bar.ts'
import './nuxy-command-palette.ts'
import type { DeeplinkSource, ShellAction } from '@nuxyorg/core'
import { isShellActionClickable } from '@nuxyorg/core'
import type { HoldProgress, OmniInputElement, Provider, ProviderState } from './types.ts'
import { renderListRow } from './home-rows.ts'
import type { OmnibarSection } from './utils/list-results.ts'
import { buildProviderCardGroups } from './utils/list-results.ts'
import { syncToolAttachments } from './utils/attachments.ts'
import { fitChips } from './utils/footer-overflow.ts'
import { hintMatches, splitHoldTemplate } from './utils/hold-label.ts'
import { decideFooterCompact, type FooterCompactState } from './utils/glance.ts'
import { OverlayScrollbar } from './utils/overlay-scrollbar.ts'
import { animate, animateOut, exitAnimationsEnabled, Motion } from '../shared/motion.ts'

/** Tool exit: opacity-led, small Y + scale; mirrored by enter CSS. */
const TOOL_EXIT_KEYFRAMES: Keyframe[] = [
  { opacity: 1, transform: 'translateY(0) scale(1)' },
  { opacity: 0, transform: 'translateY(6px) scale(0.98)' },
]

const TOOL_EXITING_CLASS = 'nuxy-shell-tool-wrapper--exiting'

/** Panel-only launcher show entrance (Electron window opacity stays untouched). */
const SHOW_ENTRANCE_KEYFRAMES: Keyframe[] = [
  { opacity: 0, transform: 'scale(0.98)' },
  { opacity: 1, transform: 'scale(1)' },
]

function holdTargetMatches(action: ShellAction, holdProgress: HoldProgress | null): boolean {
  return hintMatches(action, holdProgress?.hint ?? null)
}

/** "Hold" words of a hold chip; they shimmer after the key was released too early. */
function renderHoldWords(words: string, nudged: boolean): TemplateResult {
  return nudged
    ? html`<nuxy-shimmer-text
        class="nuxy-shortcut-action__hold"
        size="inherit"
        once
        text=${words}
      ></nuxy-shimmer-text>`
    : html`<span class="nuxy-shortcut-action__hold">${words}</span>`
}

interface ResultItem {
  id: string
  title: string
  value?: string
  meta?: {
    left?: { text: string; badge: string }
    right?: { text: string; badge: string }
  }
}

function createToolHost(ctrl: ShellController): HTMLElement & {
  extensionId: string
  query: string
  committedQuery: string
  deeplinkSource: DeeplinkSource | null
} {
  const Ctor = customElements.get('nuxy-tool-host') as CustomElementConstructor | undefined
  if (!Ctor) {
    throw new Error('nuxy-tool-host is not registered')
  }
  const host = new Ctor() as HTMLElement & {
    extensionId: string
    query: string
    committedQuery: string
    deeplinkSource: DeeplinkSource | null
  }
  host.extensionId = ctrl.state.activeTool ?? ''
  host.query = ctrl.state.query
  host.deeplinkSource = ctrl.state.deeplinkSource
  host.committedQuery = ctrl.state.deeplinkPath ?? ctrl.state.savedQuery
  host.setAttribute('loading-message', ctrl.t.t('loading'))
  return host
}

@customElement('nuxy-shell-view')
export class NuxyShellViewElement extends LitElement {
  static styles = css`
    @keyframes nuxy-slide-fade-in {
      from {
        opacity: 0;
        transform: translateY(calc(8px * var(--motion-distance)));
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    @keyframes nuxy-fade-in-up {
      from {
        opacity: 0;
        transform: translateY(calc(4px * var(--motion-distance)));
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    @keyframes pulse {
      0%,
      100% {
        opacity: 1;
      }
      50% {
        opacity: 0.5;
      }
    }

    .nuxy-shell-backdrop {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      background-color: transparent;
      z-index: var(--z-backdrop);
    }

    .nuxy-main-wrapper {
      position: relative;
      max-height: var(--shell-home-max-height, none);
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      justify-content: space-between;
      background-color: var(--bg-base);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      border-radius: max(0px, calc(var(--radius-xl) - var(--shell-frame-width, 1px)));
      z-index: 1;
    }

    .nuxy-shell-body {
      width: 100%;
      color: var(--syntax-variable);
      display: flex;
      flex-direction: column;
      min-height: 0;
      flex: 1;
    }

    /* Holds the results panel and its overlay thumb (positioned against this box). */
    .nuxy-shell-results {
      position: relative;
      display: flex;
      flex-direction: column;
      flex: 0 1 auto;
      min-height: 0;
    }

    .nuxy-shell-results-panel {
      border-top: 1px solid var(--syntax-comment);
      overflow-y: auto;
      flex: 0 1 auto;
      min-height: 0;
      /* No native bar: it took width, so the items shifted sideways whenever the list
         started or stopped overflowing. The overlay thumb below shows the position. */
      scrollbar-width: none;
    }

    .nuxy-shell-results-thumb {
      position: absolute;
      top: 0;
      right: 2px;
      width: 2px;
      border-radius: var(--radius-full, 999px);
      background: var(--scrollbar-thumb, rgba(255, 255, 255, 0.15));
      pointer-events: none;
      opacity: 0;
      transition: opacity var(--motion-duration-normal) var(--motion-ease-out);
    }

    .nuxy-shell-results-thumb[data-visible] {
      opacity: 1;
    }

    /* Subtitles fit the width the titles set; they never widen it. Many quote the
       query ("Ask Ollama — "…""), so with the main-screen auto width measuring
       max-content, each typed letter widened the window. Long ones get an ellipsis. */
    .nuxy-shell-results-panel nuxy-list-item-meta {
      contain: inline-size;
    }

    .nuxy-zone {
      display: grid;
      grid-template-rows: 0fr;
      transition: grid-template-rows var(--motion-duration-moderate) var(--motion-ease-out);
    }

    .nuxy-zone[data-visible] {
      grid-template-rows: 1fr;
    }

    .nuxy-zone-inner {
      overflow: hidden;
      min-height: 0;
    }

    .nuxy-zone[data-visible] + .nuxy-zone[data-visible],
    .nuxy-zone[data-visible] + .nuxy-shell-results-section,
    .nuxy-shell-results-section + .nuxy-zone[data-visible] {
      border-top: 1px solid var(--syntax-comment);
    }

    .nuxy-shell-results-section + .nuxy-shell-results-section {
      border-top: 1px solid var(--syntax-comment);
    }

    /* Result cards pad themselves like list rows; no extra inset (avoids box-in-box). */
    .nuxy-shell-results-section__body {
      display: flex;
      flex-direction: column;
      gap: 0;
      padding: 0 0 var(--space-2);
    }

    .nuxy-shell-results-section__skeletons {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      padding: 0 var(--space-5) var(--space-3);
    }

    nuxy-compare-card[data-active] {
      border-color: rgba(255, 255, 255, 0.2);
      background: rgba(255, 255, 255, 0.06);
    }

    .nuxy-shell-tool-loading {
      color: var(--syntax-variable);
      padding: var(--space-4) var(--space-5);
      animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
      font-size: var(--font-md);
    }

    .nuxy-shell-tool-wrapper {
      border-top: 1px solid var(--syntax-comment);
      flex: 1;
      min-height: 0;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      animation: nuxy-slide-fade-in var(--motion-duration-moderate) var(--motion-ease-out);
      transform-origin: top;
    }

    .nuxy-shell-tool-wrapper--exiting {
      animation: none;
      pointer-events: none;
    }

    .nuxy-shell-tool-wrapper--omnibar-bottom {
      border-top: none;
    }

    .nuxy-shell-omni-bar--bottom {
      border-top: 1px solid var(--syntax-comment);
    }

    .nuxy-shell-footer {
      position: relative;
      flex-shrink: 0;
      /* The status bar fits the window; it never widens it. Without this its hints
         (which change with the selection) fed the main-screen auto width, so moving
         the selection resized and re-centered the window. */
      contain: inline-size;
      overflow: hidden;
    }

    /* Summary and glance texts give way with an ellipsis when the bar is narrow. */
    .nuxy-shell-footer__summary {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Compact form (bar too narrow for the texts): icon + short value per source. */
    .nuxy-shell-footer__summary--compact,
    .nuxy-shell-footer__glance-chip {
      display: inline-block;
      white-space: nowrap;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }

    /* Bottom on the baseline, then lowered so the icon centre meets the digits'
       centre (half the cap height); flex centring used the line box instead. */
    .nuxy-shell-footer__icon {
      vertical-align: -0.2em;
      margin-inline-end: 0.3em;
    }

    .nuxy-shell-footer nuxy-shortcut-hint:has(.nuxy-shell-footer__glance-chip) {
      gap: var(--space-3);
      flex-shrink: 1;
      min-width: 0;
      overflow: hidden;
    }

    .nuxy-shell-footer nuxy-shortcut-hint:has(.nuxy-shell-footer__glance) {
      flex-shrink: 1;
      min-width: 0;
      overflow: hidden;
    }

    .nuxy-shell-footer nuxy-shortcut-bar {
      justify-content: space-between;
    }

    /* One line only: chips that do not fit are hidden and offered in Ctrl+K. */
    .nuxy-shell-footer nuxy-shortcut-hint {
      flex-wrap: nowrap;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .nuxy-shell-footer .nuxy-shell-footer__hints {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
    }

    .nuxy-shell-footer .nuxy-shortcut-action {
      flex-shrink: 0;
    }

    /* "Hold" / "basılı tut" around the key of a hold action; the label stays primary. */
    .nuxy-shell-footer .nuxy-shortcut-action__hold {
      color: var(--text-muted);
    }

    /* The shimmering "Hold" sits on the same baseline as the footer text spans. */
    .nuxy-shell-footer nuxy-shimmer-text.nuxy-shortcut-action__hold {
      transform: translateY(var(--footer-text-offset, 0px));
      /* Same muted color as the resting "Hold"; only the sweeping highlight shows. */
      --nuxy-shimmer-base: var(--text-muted);
    }

    /* Theme token: vertical nudge for status-bar text (kbd boxes stay put), e.g.
       -2px in the cursor theme. transform leaves layout and overflow measuring alone. */
    .nuxy-shell-footer nuxy-shortcut-hint span:not(.nuxy-shortcut-action) {
      display: inline-block;
      transform: translateY(var(--footer-text-offset, 0px));
    }

    .nuxy-shell-footer [data-overflow] {
      visibility: hidden;
    }

    .nuxy-shell-row--hidden {
      opacity: 0.55;
    }

    .nuxy-shell-row__icon {
      position: relative;
      display: inline-flex;
      flex-shrink: 0;
    }

    .nuxy-shell-row__attention {
      position: absolute;
      top: -2px;
      right: -2px;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--color-warning);
      box-shadow: 0 0 0 1.5px var(--bg-primary, #111);
    }

    :host-context(:root[data-animations='off']) .nuxy-shell-tool-loading,
    :host-context(:root[data-animations='reduced']) .nuxy-shell-tool-loading {
      animation: none;
    }

    :host-context(:root[data-animations='off']) .nuxy-shell-tool-wrapper {
      animation: none;
    }

    :host-context(:root[data-animations='off']) .nuxy-zone,
    :host-context(:root[data-animations='reduced']) .nuxy-zone {
      transition: none;
    }
  `

  private controller: ShellController | null = null
  private toolHostEl:
    | (HTMLElement & {
        extensionId: string
        query: string
        committedQuery: string
        deeplinkSource: DeeplinkSource | null
      })
    | null = null
  private lastActiveTool: string | null = null
  /** Set while the open tool fades out before `returnToShell` closes it. */
  private toolExiting = false
  private readonly _toolWrapperRef = createRef<HTMLElement>()
  private readonly _mainWrapperRef = createRef<HTMLElement>()
  private _offWindowShow: (() => void) | null = null
  private _autoSizeObserver: MutationObserver | null = null
  private _autoSizeRaf: number | null = null
  private _inputEl: OmniInputElement | null = null
  private _didInitialPosition = false
  private readonly _shellRef = createRef<HTMLElement>()
  private readonly _resultsPanelRef = createRef<HTMLElement>()
  private readonly _resultsThumbRef = createRef<HTMLElement>()
  private readonly _resultsScrollbar = new OverlayScrollbar()
  private readonly _footerRef = createRef<HTMLElement>()
  /** Left status-bar group; its chips are measured to move overflow into Ctrl+K. */
  private readonly _footerHintsRef = createRef<HTMLElement>()
  private _footerResizeObserver: ResizeObserver | null = null
  /** Home status-bar texts (left summary, right glance); measured for the compact form. */
  private readonly _footerSummaryRef = createRef<HTMLElement>()
  private readonly _footerGlanceRef = createRef<HTMLElement>()
  /** Identity of the home status-bar texts, so a change re-measures the full form. */
  private _footerTextKey = ''
  private _footerCompact: FooterCompactState = { compact: false, fit: null }
  /** Pending frame for the main-screen auto width (one measure per frame). */
  private _homeAutoSizeRaf: number | null = null

  @queryDecorator('nuxy-shell-omni-bar')
  declare private omniBarEl: HTMLElement & { nativeInput?: OmniInputElement | null }

  @queryDecorator('nuxy-command-palette')
  declare private commandPaletteEl: (HTMLElement & { nativeInput?: HTMLInputElement | null }) | null

  connectedCallback(): void {
    super.connectedCallback()
    if (this.controller) return
    this.controller = new ShellController(() => this.requestUpdate())
    this.controller.connect()
    this.controller.refs.playToolExit = () => this._playToolExit()
    // Fire-and-forget: must not delay focus or input readiness.
    this._offWindowShow =
      window.core?.window?.onShow?.(() => {
        this._playShowEntrance()
      }) ?? null
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this._offWindowShow?.()
    this._offWindowShow = null
    this.toolExiting = false
    this._unobserveToolContent()
    this._footerResizeObserver?.disconnect()
    this._footerResizeObserver = null
    this._resultsScrollbar.detach()
    if (this._homeAutoSizeRaf !== null) cancelAnimationFrame(this._homeAutoSizeRaf)
    this._homeAutoSizeRaf = null
    this.controller?.disconnect()
    this.controller = null
    this._inputEl = null
    this._didInitialPosition = false
  }

  /** Subtle panel fade+scale on launcher show; hide stays instant. */
  private _playShowEntrance(): void {
    animate(this._mainWrapperRef.value, SHOW_ENTRANCE_KEYFRAMES, {
      duration: Motion.duration.fast,
      easing: Motion.ease.out,
    })
  }

  private _clearToolHost(): void {
    this._unobserveToolContent()
    if (this.toolHostEl) {
      this.toolHostEl.remove()
      this.toolHostEl = null
    }
    this.lastActiveTool = null
    this.toolExiting = false
  }

  /**
   * Fades the open tool out; the controller awaits this before it deactivates
   * the tool, so the window keeps the tool's size during the fade and the home
   * screen is measured only once the tool is gone. Always settles (timeout
   * fallback: a hidden window may not advance animations).
   */
  private async _playToolExit(): Promise<void> {
    const wrapper = this._toolWrapperRef.value
    if (!exitAnimationsEnabled()) return
    if (!wrapper?.isConnected || document.visibilityState === 'hidden') return
    this.toolExiting = true
    wrapper.classList.add(TOOL_EXITING_CLASS)
    const duration = Motion.duration.normal
    await Promise.race([
      animateOut(wrapper, TOOL_EXIT_KEYFRAMES, {
        duration,
        easing: Motion.ease.in,
        fill: 'forwards',
      }),
      new Promise<void>((resolve) => setTimeout(resolve, duration + 100)),
    ])
  }

  private _mountToolHost(ctrl: ShellController): HTMLElement {
    if (this.toolHostEl) {
      this.toolHostEl.remove()
      this.toolHostEl = null
    }
    // A tool opened during another's exit fade reuses the wrapper: drop the
    // fade's forwards fill so the new tool is visible.
    const wrapper = this._toolWrapperRef.value
    wrapper?.getAnimations?.().forEach((a) => a.cancel())
    wrapper?.classList.remove(TOOL_EXITING_CLASS)
    this.toolExiting = false
    const newHost = createToolHost(ctrl)
    this.toolHostEl = newHost
    this.lastActiveTool = ctrl.state.activeTool
    this._observeToolContent(newHost)
    syncToolAttachments(newHost, ctrl.toolAttachments)
    return newHost
  }

  /**
   * Re-fits auto-sized tools (`behavior.windowSize`) whenever their DOM changes —
   * first render after the frontend loads, filtering, async results. Batched per frame.
   */
  private _observeToolContent(host: HTMLElement): void {
    this._unobserveToolContent()
    if (this.controller) this.controller.refs.toolHost = host
    if (typeof MutationObserver === 'undefined') return
    const schedule = (): void => {
      // The tool element mounts asynchronously; hand it the omnibar attachments once it exists.
      if (this.controller) syncToolAttachments(host, this.controller.toolAttachments)
      if (this._autoSizeRaf !== null) return
      this._autoSizeRaf = requestAnimationFrame(() => {
        this._autoSizeRaf = null
        this.controller?.syncToolAutoSize()
      })
    }
    this._autoSizeObserver = new MutationObserver(schedule)
    this._autoSizeObserver.observe(host, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    schedule()
  }

  private _unobserveToolContent(): void {
    if (this.controller) this.controller.refs.toolHost = null
    this._autoSizeObserver?.disconnect()
    this._autoSizeObserver = null
    if (this._autoSizeRaf !== null) {
      cancelAnimationFrame(this._autoSizeRaf)
      this._autoSizeRaf = null
    }
  }

  /**
   * Keeps the status bar on one line: counts the tool chips that fit and hands
   * the rest to Ctrl+K (see `ShellController.setFooterVisibleCount`). Hidden
   * chips keep their box (`visibility: hidden`), so measuring is stable.
   */
  private _measureFooter(): void {
    const ctrl = this.controller
    const box = this._footerHintsRef.value
    if (!ctrl) return
    if (!box) {
      ctrl.setFooterVisibleCount(null)
      return
    }
    if (!this._footerResizeObserver && typeof ResizeObserver !== 'undefined') {
      this._footerResizeObserver = new ResizeObserver(() => {
        this._measureFooter()
        this._measureFooterCompact()
      })
      this._footerResizeObserver.observe(box)
    }
    const chips = Array.from(box.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.dataset.hintIndex !== undefined
    )
    if (chips.length === 0) {
      ctrl.setFooterVisibleCount(null)
      return
    }
    const fit = fitChips(
      box.getBoundingClientRect(),
      chips.map((el) => el.getBoundingClientRect())
    )
    ctrl.setFooterVisibleCount(fit >= chips.length ? null : fit)
  }

  /**
   * Home status bar: when the summary / glance texts get cut, switch to the
   * compact form (icon + short value per source) until the bar is wide enough
   * for the full texts again (see `decideFooterCompact`).
   */
  private _measureFooterCompact(): void {
    const bar = this._footerHintsRef.value?.parentElement
    const texts = [this._footerSummaryRef.value, this._footerGlanceRef.value].filter(
      (el): el is HTMLElement => el != null && el.isConnected
    )
    const shown = this._footerTextKey !== ''
    const next =
      !bar || !shown
        ? { compact: false, fit: null }
        : decideFooterCompact(this._footerCompact, {
            key: this._footerTextKey,
            barWidth: bar.clientWidth,
            overflow: this._footerCompact.compact
              ? 0
              : texts.reduce((sum, el) => sum + Math.max(0, el.scrollWidth - el.clientWidth), 0),
          })
    if (next.compact === this._footerCompact.compact && next.fit === this._footerCompact.fit) return
    const changed = next.compact !== this._footerCompact.compact
    this._footerCompact = next
    if (changed) this.requestUpdate()
  }

  protected updated(): void {
    const ctrl = this.controller
    if (!ctrl) return
    const s = ctrl.state

    this._measureFooter()
    this._measureFooterCompact()
    // Main screen auto width: re-fit after each render (results, glance, hints changed).
    if (!s.activeTool && this._homeAutoSizeRaf === null) {
      this._homeAutoSizeRaf = requestAnimationFrame(() => {
        this._homeAutoSizeRaf = null
        this.controller?.syncHomeAutoSize()
      })
    }

    ctrl.refs.container = this._shellRef.value ?? null
    ctrl.refs.resultsPanel = this._resultsPanelRef.value?.isConnected
      ? this._resultsPanelRef.value
      : null
    this._resultsScrollbar.attach(
      ctrl.refs.resultsPanel,
      this._resultsThumbRef.value?.isConnected ? this._resultsThumbRef.value : null
    )
    if (ctrl.refs.container && !this._didInitialPosition) {
      this._didInitialPosition = true
      ctrl.onContainerReady()
    }

    const omniEl = this.omniBarEl
    if (omniEl) {
      const input = omniEl.nativeInput ?? null
      this._inputEl = input
      ctrl.refs.input = input
      if (input && input.value !== s.query) {
        input.value = s.query
      }
      const placeholder = ctrl.resolveOmniBarPlaceholder()
      if (input && input.placeholder !== placeholder) {
        input.placeholder = placeholder
      }
      if (!s.showCommandPalette) {
        ctrl.ensureShellFocus()
      }
      ctrl.bindOmniBarInput(input)
    }

    ctrl.refs.commandPaletteInput = this.commandPaletteEl?.nativeInput ?? null
  }

  private renderOmniBar(omniBarAtBottom = false) {
    const ctrl = this.controller
    if (!ctrl) return nothing
    const { query, showOmniBar, bridge } = ctrl.state
    const activeToolName = ctrl.activeToolName
    const t = ctrl.t.t
    const isLoading =
      ctrl.state.routing ||
      bridge.omniBarLoading ||
      Object.values(ctrl.state.providerStates).some((s) => s.loading)
    const showPortalRegion = bridge.omniBarPortal != null
    const placeholder = ctrl.resolveOmniBarPlaceholder()

    return html`
      <nuxy-shell-omni-bar
        class=${omniBarAtBottom ? 'nuxy-shell-omni-bar--bottom' : ''}
        .query=${query}
        .placeholder=${placeholder}
        aria-label=${t('omniBar.ariaLabel')}
        .activeToolName=${activeToolName ?? ''}
        .toolPath=${ctrl.activeToolPath}
        ?static=${!showOmniBar}
        ?disabled=${!showOmniBar}
        ?loading=${isLoading}
        .attachments=${ctrl.state.attachments}
        .attachmentSelected=${ctrl.state.attachmentSelected}
        @paste=${(e: ClipboardEvent) => ctrl.handlePaste(e)}
        @dragover=${(e: DragEvent) => ctrl.handleDragOver(e)}
        @drop=${(e: DragEvent) => ctrl.handleDrop(e)}
        @mousedown=${(e: MouseEvent) => ctrl.handleDragMouseDown(e)}
        @click=${() => showOmniBar && ctrl.refs.input?.focus()}
        @nuxy-omni-input=${(e: CustomEvent<{ value: string }>) => {
          ctrl.handleQueryChange(e.detail.value)
        }}
        @nuxy-omni-keydown=${(e: CustomEvent<{ nativeEvent: KeyboardEvent }>) => {
          ctrl.handleOmniKeyDown(e.detail.nativeEvent)
          if (e.detail.nativeEvent.defaultPrevented) e.stopPropagation()
        }}
        @keydown=${(e: KeyboardEvent) => {
          const target = (e.composedPath?.()[0] || e.target) as HTMLElement
          if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
            ctrl.handleOmniKeyDown(e)
          }
        }}
      >
        ${showPortalRegion
          ? html`
              <nuxy-portal-host
                id="nuxy-omnibar-portal-host"
                .portalElement=${bridge.omniBarPortal}
                @mousedown=${(e: MouseEvent) => e.stopPropagation()}
              ></nuxy-portal-host>
            `
          : nothing}
      </nuxy-shell-omni-bar>
    `
  }

  private renderSectionHeader(label: string, loading = false) {
    return html`
      <nuxy-section-header label=${label}>
        ${loading ? html`<nuxy-spinner slot="action" size="sm"></nuxy-spinner>` : nothing}
      </nuxy-section-header>
    `
  }

  private renderProviderResults(
    providerStates: Record<string, ProviderState>,
    copiedId: string | null,
    selectedIndex: number,
    providers: Provider[],
    cardStartIndex = 0
  ) {
    const ctrl = this.controller
    if (!ctrl) return nothing
    let flatIndex = cardStartIndex

    return html`
      ${buildProviderCardGroups(providerStates, providers).map((group) => {
        if (group.items.length === 0) {
          const skeletonHeight = group.type === 'compare' ? 70 : 38
          return html`
            <section class="nuxy-shell-results-section">
              ${this.renderSectionHeader(group.name, true)}
              <div class="nuxy-shell-results-section__skeletons">
                <nuxy-skeleton height=${skeletonHeight}></nuxy-skeleton>
              </div>
            </section>
          `
        }

        if (group.type === 'result') {
          return html`
            <section class="nuxy-shell-results-section">
              ${this.renderSectionHeader(group.name, group.loading)}
              <div class="nuxy-shell-results-section__body">
                ${group.items.map((item) => {
                  const currentIndex = flatIndex++
                  const active = currentIndex === selectedIndex
                  return html`
                    <nuxy-result-card
                      item-id=${item.id}
                      title=${item.title}
                      value=${item.value || nothing}
                      icon=${item.icon || nothing}
                      ?actionable=${Boolean(item.execute)}
                      ?copied=${copiedId === item.id}
                      ?data-active=${active}
                      role="option"
                      aria-selected=${active ? 'true' : 'false'}
                      @nuxy-result-card-copy=${(e: CustomEvent<{ id: string }>) =>
                        ctrl.handleCopy(e.detail.id)}
                      @nuxy-result-card-activate=${() => void ctrl.handleItemClick(item)}
                    ></nuxy-result-card>
                  `
                })}
              </div>
            </section>
          `
        }

        return html`
          <section class="nuxy-shell-results-section">
            ${this.renderSectionHeader(group.name, group.loading)}
            <div class="nuxy-shell-results-section__body">
              ${group.items.map((item) => {
                const meta = (item as ResultItem).meta
                const currentIndex = flatIndex++
                const active = currentIndex === selectedIndex
                return html`
                  <nuxy-compare-card
                    item-id=${item.id}
                    value=${item.value || nothing}
                    .meta=${meta ?? null}
                    ?copied=${copiedId === item.id}
                    ?data-active=${active}
                    role="option"
                    aria-selected=${active ? 'true' : 'false'}
                    @nuxy-result-card-copy=${(e: CustomEvent<{ id: string }>) =>
                      ctrl.handleCopy(e.detail.id)}
                  ></nuxy-compare-card>
                `
              })}
            </div>
          </section>
        `
      })}
    `
  }

  private renderOmnibarSections(
    sections: OmnibarSection[],
    selectedIndex: number,
    isAnyListProviderLoading: boolean,
    startIndex = 0
  ) {
    let flatIndex = startIndex

    const renderedSections = sections.map((section) => {
      if (section.items.length === 0 && !section.loading) return nothing

      const sectionStart = flatIndex

      const listItems = section.items.map((item) => {
        const currentIndex = flatIndex++
        return renderListRow(item, {
          active: currentIndex === selectedIndex,
          hiddenLabel: this.controller?.t.t('home.hiddenTag') || 'hidden',
          onClick: (it) => void this.controller?.handleItemClick(it),
        })
      })

      const sectionEnd = flatIndex
      const localActiveIndex =
        selectedIndex >= sectionStart && selectedIndex < sectionEnd
          ? selectedIndex - sectionStart
          : -1

      // `list-key` forces the highlight to snap when the section identity changes
      // (home category drill-in reuses the same <nuxy-list> node).
      const listEl = html`
        <nuxy-list role="presentation" list-key=${section.id} active-index=${localActiveIndex}
          >${listItems}</nuxy-list
        >
      `

      const sectionLabel = section.labelKey
        ? this.controller?.t.t(section.labelKey) || section.label
        : section.label

      return html`
        <section class="nuxy-shell-results-section">
          ${sectionLabel ? this.renderSectionHeader(sectionLabel, section.loading) : nothing}
          ${listEl}
          ${section.loading && section.items.length === 0
            ? html`
                <div class="nuxy-shell-results-section__skeletons">
                  <nuxy-skeleton height="38"></nuxy-skeleton>
                </div>
              `
            : nothing}
        </section>
      `
    })

    return html`
      ${renderedSections}
      ${isAnyListProviderLoading && !sections.some((s) => s.loading)
        ? html`
            <section class="nuxy-shell-results-section">
              <div class="nuxy-shell-results-section__skeletons">
                <nuxy-skeleton height="38"></nuxy-skeleton>
                <nuxy-skeleton height="38" width="80%"></nuxy-skeleton>
              </div>
            </section>
          `
        : nothing}
    `
  }

  private hasVisibleProviderResults(providerStates: Record<string, ProviderState>): boolean {
    return buildProviderCardGroups(providerStates).length > 0
  }

  private renderResultsPanel(
    providerStates: Record<string, ProviderState>,
    sections: OmnibarSection[],
    selectedIndex: number,
    isAnyListProviderLoading: boolean,
    copiedId: string | null
  ) {
    const ctrl = this.controller
    if (!ctrl) return nothing

    const hasProviderContent = this.hasVisibleProviderResults(providerStates)
    const isToolZone = (section: OmnibarSection) =>
      section.id === 'tools' || section.id === 'attach' || Boolean(section.home)
    const toolSections = sections.filter(isToolZone)
    const listProviderSections = sections.filter((section) => !isToolZone(section))
    const hasToolsContent = toolSections.some((section) => section.items.length > 0)
    const hasListProviderContent =
      listProviderSections.some((section) => section.items.length > 0 || section.loading) ||
      isAnyListProviderLoading
    const toolsFlatCount = toolSections.reduce((count, section) => count + section.items.length, 0)
    const cardCount = ctrl.state.providerCardItems.length

    if (!hasProviderContent && !hasToolsContent && !hasListProviderContent) return nothing

    return html`
      <div class="nuxy-shell-results">
        <div
          ${ref(this._resultsPanelRef)}
          class="nuxy-shell-results-panel"
          role="listbox"
          aria-label=${ctrl.t.t('results.ariaLabel')}
        >
          <div class="nuxy-zone" ?data-visible=${hasProviderContent}>
            <div class="nuxy-zone-inner">
              ${hasProviderContent
                ? this.renderProviderResults(
                    providerStates,
                    copiedId,
                    selectedIndex,
                    ctrl.state.providers,
                    0
                  )
                : nothing}
            </div>
          </div>
          ${hasToolsContent
            ? this.renderOmnibarSections(toolSections, selectedIndex, false, cardCount)
            : nothing}
          <div class="nuxy-zone" ?data-visible=${hasListProviderContent}>
            <div class="nuxy-zone-inner">
              ${hasListProviderContent
                ? this.renderOmnibarSections(
                    listProviderSections,
                    selectedIndex,
                    isAnyListProviderLoading,
                    cardCount + toolsFlatCount
                  )
                : nothing}
            </div>
          </div>
        </div>
        <div
          ${ref(this._resultsThumbRef)}
          class="nuxy-shell-results-thumb"
          aria-hidden="true"
        ></div>
      </div>
    `
  }

  private renderShortcutBar(
    toolActions: ShellAction[],
    keyActionHints: ShellAction[],
    footerPortal: HTMLElement | null
  ) {
    const ctrl = this.controller
    if (!ctrl) return nothing
    const {
      tools,
      activeTool,
      selectedIndex,
      navigableResults,
      extensionSummary,
      holdProgress,
      holdNudge,
    } = ctrl.state
    const t = ctrl.t.t
    const holdWords = splitHoldTemplate(t('footer.hold'))

    const homeHints = activeTool ? [] : ctrl.homeStatusHints
    const statusHints = activeTool ? keyActionHints : homeHints
    const hasFooterContent = footerPortal != null || statusHints.length > 0
    const visibleCount = ctrl.footerVisibleCount ?? Infinity
    // Home info (updates, weather, clocks): right side, only while nothing is selected.
    const glance = activeTool ? [] : ctrl.footerGlanceChips
    const summaryParts = extensionSummary
      ? [
          extensionSummary.tools > 0
            ? t('footer.tools', { count: extensionSummary.tools }, extensionSummary.tools)
            : null,
          extensionSummary.themes > 0
            ? t('footer.themes', { count: extensionSummary.themes }, extensionSummary.themes)
            : null,
          extensionSummary.iconpacks > 0
            ? t(
                'footer.iconpacks',
                { count: extensionSummary.iconpacks },
                extensionSummary.iconpacks
              )
            : null,
          extensionSummary.uikit > 0
            ? t('footer.uikit', { count: extensionSummary.uikit }, extensionSummary.uikit)
            : null,
        ].filter(Boolean)
      : []
    const summaryCount = extensionSummary
      ? extensionSummary.tools +
        extensionSummary.themes +
        extensionSummary.iconpacks +
        extensionSummary.uikit
      : tools.length + 1
    const summaryText = extensionSummary
      ? summaryParts.join(' · ')
      : t('footer.extensionsLoaded', { count: tools.length + 1 })
    const showSummary = !hasFooterContent
    const showGlance =
      glance.length > 0 &&
      !(selectedIndex >= 0 && navigableResults.length > 0 && !activeTool) &&
      toolActions.length === 0
    this._footerTextKey = showSummary
      ? [summaryText, ...(showGlance ? glance.map((c) => c.text) : [])].join('\n')
      : ''
    const compact = showSummary && this._footerCompact.compact

    // Footer hints are clickable too; keep keyboard focus where it was.
    const keepFocus = (e: MouseEvent) => e.preventDefault()
    const paletteHint = html`<span
      class="nuxy-shortcut-action"
      @mousedown=${keepFocus}
      @click=${() => ctrl.toggleCommandPalette()}
    >
      <nuxy-kbd keys="Ctrl"></nuxy-kbd>
      <nuxy-kbd keys="K"></nuxy-kbd>
      <span>${t('footer.toActions')}</span>
    </span>`

    return html`
      <nuxy-shortcut-bar>
        <nuxy-shortcut-hint class="nuxy-shell-footer__hints" ${ref(this._footerHintsRef)}>
          ${hasFooterContent
            ? html`
                ${footerPortal
                  ? html`<nuxy-portal-host
                      id="nuxy-footer-portal-host"
                      .portalElement=${footerPortal}
                    ></nuxy-portal-host>`
                  : nothing}
                ${statusHints.map((a, i) => {
                  const clickable = isShellActionClickable(a)
                  return html`
                    ${i > 0 || footerPortal
                      ? html`<nuxy-shortcut-sep
                          ?data-overflow=${i >= visibleCount}
                        ></nuxy-shortcut-sep>`
                      : nothing}
                    <span
                      class="nuxy-shortcut-action${clickable
                        ? ''
                        : ' nuxy-shortcut-action--display'}"
                      data-hint-index=${i}
                      ?data-overflow=${i >= visibleCount}
                      @click=${clickable ? () => a.handler?.() : undefined}
                    >
                      ${a.trigger === 'hold' && holdWords.before
                        ? renderHoldWords(holdWords.before, hintMatches(a, holdNudge))
                        : nothing}
                      ${(Array.isArray(a.hint) ? a.hint : a.hint ? [a.hint] : []).map(
                        (k) => html`
                          <nuxy-kbd
                            .keys=${k}
                            .holdMs=${holdTargetMatches(a, holdProgress) ? holdProgress!.ms : null}
                          ></nuxy-kbd>
                        `
                      )}
                      ${a.trigger === 'hold' && holdWords.after
                        ? renderHoldWords(holdWords.after, hintMatches(a, holdNudge))
                        : nothing}
                      <span>${a.label}</span>
                    </span>
                  `
                })}
              `
            : compact
              ? html`<span
                  class="nuxy-shell-footer__summary nuxy-shell-footer__summary--compact"
                  title=${summaryText}
                  ><nuxy-icon
                    name="grid"
                    class="nuxy-shell-footer__icon"
                    size="1.15em"
                    stroke-width="2"
                    opacity="1"
                  ></nuxy-icon
                  >${summaryCount}</span
                >`
              : html`<span class="nuxy-shell-footer__summary" ${ref(this._footerSummaryRef)}
                  >${summaryText}</span
                >`}
        </nuxy-shortcut-hint>

        <nuxy-shortcut-hint>
          ${selectedIndex >= 0 && navigableResults.length > 0 && !activeTool
            ? html`
                <span
                  class="nuxy-shortcut-action"
                  @mousedown=${keepFocus}
                  @click=${() => void ctrl.handleItemClick(navigableResults[selectedIndex])}
                >
                  <span>${t('footer.pressToRun')}</span>
                  <nuxy-kbd keys="↵"></nuxy-kbd>
                  <span>${t('footer.toRun')}</span>
                </span>
                ${ctrl.itemToolId(navigableResults[selectedIndex])
                  ? html`
                      <nuxy-shortcut-sep></nuxy-shortcut-sep>
                      <span
                        class="nuxy-shortcut-action"
                        @mousedown=${keepFocus}
                        @click=${() => ctrl.openItemTool(navigableResults[selectedIndex])}
                      >
                        <nuxy-kbd keys="⇧"></nuxy-kbd>
                        <nuxy-kbd keys="↵"></nuxy-kbd>
                        <span>${t('footer.toOpenTool')}</span>
                      </span>
                    `
                  : nothing}
                ${toolActions.length > 0
                  ? html`
                      <nuxy-shortcut-sep></nuxy-shortcut-sep>
                      ${paletteHint}
                    `
                  : nothing}
              `
            : toolActions.length > 0
              ? paletteHint
              : !showGlance
                ? nothing
                : compact
                  ? glance.map(
                      (chip) =>
                        html`<span class="nuxy-shell-footer__glance-chip" title=${chip.text}
                          >${chip.icon
                            ? html`<nuxy-icon
                                name=${chip.icon}
                                class="nuxy-shell-footer__icon"
                                size="1.15em"
                                stroke-width="2"
                                opacity="1"
                              ></nuxy-icon>`
                            : nothing}<span>${chip.short}</span></span
                        >`
                    )
                  : html`<span
                      class="nuxy-shell-footer__summary nuxy-shell-footer__glance"
                      ${ref(this._footerGlanceRef)}
                      >${glance.map((c) => c.text).join(' · ')}</span
                    >`}
        </nuxy-shortcut-hint>
      </nuxy-shortcut-bar>
    `
  }

  render() {
    const ctrl = this.controller
    if (!ctrl) return nothing

    const s = ctrl.state
    const styleStr = toInlineStyle(ctrl.containerStyle())

    // Keep same tool host across renders. Tool→home fades out in `_playToolExit`
    // before the tool is deactivated; tool→tool swaps mount the new host at once.
    let toolHostEl: HTMLElement | null = null
    if (s.activeTool) {
      if (this.lastActiveTool !== s.activeTool || !this.toolHostEl?.isConnected) {
        toolHostEl = this._mountToolHost(ctrl)
      } else if (this.toolHostEl) {
        this.toolHostEl.extensionId = s.activeTool
        this.toolHostEl.query = s.query
        this.toolHostEl.deeplinkSource = s.deeplinkSource
        this.toolHostEl.committedQuery = s.deeplinkPath ?? s.savedQuery
        syncToolAttachments(this.toolHostEl, ctrl.toolAttachments)
        toolHostEl = this.toolHostEl
      }
    } else if (this.toolHostEl) {
      this._clearToolHost()
    }

    const containerClass = s.themeStyles?.container ?? 'nuxy-shell-container'
    const omniBarAtBottom = Boolean(s.activeTool) && ctrl.activeToolOmniBarPosition === 'bottom'
    const toolWrapperClass = [
      'nuxy-shell-tool-wrapper',
      omniBarAtBottom ? 'nuxy-shell-tool-wrapper--omnibar-bottom' : '',
      this.toolExiting ? TOOL_EXITING_CLASS : '',
    ]
      .filter(Boolean)
      .join(' ')
    const showHome = !s.activeTool

    return html`
      <div
        class="nuxy-shell-backdrop"
        @click=${(e: MouseEvent) => {
          if (e.target === e.currentTarget) window.core?.window?.esc?.()
        }}
      >
        <nuxy-shell ${ref(this._shellRef)} class=${containerClass} style=${styleStr}>
          <nuxy-shell-resize-handles
            @nuxy-shell-resize-start=${(e: Event) => {
              const detail = (e as CustomEvent<{ direction: string; nativeEvent: MouseEvent }>)
                .detail
              ctrl.handleResizeMouseDown(detail.nativeEvent, detail.direction)
            }}
          ></nuxy-shell-resize-handles>
          <div class="nuxy-main-wrapper" ${ref(this._mainWrapperRef)}>
            <div class="nuxy-shell-body">
              ${omniBarAtBottom ? nothing : this.renderOmniBar()}
              ${showHome
                ? this.renderResultsPanel(
                    s.providerStates,
                    s.omnibarSections,
                    s.selectedIndex,
                    s.isAnyListProviderLoading,
                    s.copiedId
                  )
                : nothing}
              ${toolHostEl
                ? html`<div class=${toolWrapperClass} ${ref(this._toolWrapperRef)}>
                    ${toolHostEl}
                  </div>`
                : nothing}
              ${omniBarAtBottom ? this.renderOmniBar(true) : nothing}
            </div>
            <div class="nuxy-shell-footer" ${ref(this._footerRef)}>
              ${this.renderShortcutBar(
                ctrl.commandPaletteActions() as never[],
                s.bridge.keyActionHints as never[],
                s.bridge.footerPortal
              )}
              <nuxy-toaster></nuxy-toaster>
            </div>
          </div>
        </nuxy-shell>
        ${s.showCommandPalette
          ? html`
              <nuxy-command-palette
                .actions=${ctrl.commandPaletteActions()}
                .containerEl=${ctrl.refs.container}
                .footerEl=${this._footerRef.value ?? null}
                .position=${s.position}
                .translateFn=${ctrl.t.t}
                .onClose=${() => ctrl.closeCommandPalette()}
              ></nuxy-command-palette>
            `
          : nothing}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-shell-view': NuxyShellViewElement
  }
}
