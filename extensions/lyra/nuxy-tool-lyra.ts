import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { LyraController, formatTime } from './controller.ts'
import type { LyricLine, LyraState } from './types.ts'
import { createFollowScroll, targetScrollTop } from './utils/lyrics-scroll.ts'

const LINE_BASE =
  'display:block;padding:var(--space-1) var(--space-4);line-height:1.5;transition:color var(--motion-duration-moderate) var(--motion-ease-standard),opacity var(--motion-duration-moderate) var(--motion-ease-standard),transform var(--motion-duration-moderate) var(--motion-ease-standard)'
const WORD_FILL =
  'background:linear-gradient(90deg,var(--text-primary) var(--p),var(--text-dim) var(--p));-webkit-background-clip:text;background-clip:text;color:transparent'
const REDUCED_MOTION =
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

@customElement('nuxy-tool-lyra')
export class NuxyToolLyraElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: LyraController | null = null
  private _query = ''
  private activeLine: HTMLElement | null = null
  private scrolledTo = -2
  private followScroll = createFollowScroll()
  private followTick: ReturnType<typeof setInterval> | null = null

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
    if (this._query.trim()) this.controller?.applyPlayerHint(this._query)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.followScroll = createFollowScroll()
    this.followTick = setInterval(() => this.followScroll.tick(Date.now()), 500)
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new LyraController(() => this.requestUpdate())
    this.controller.resumeFollow = () => this.followScroll.resume()
    this.controller.scrollLyrics = (delta) => this.manualScroll(delta)
    this.controller.connect()
    if (this._query.trim()) this.controller.applyPlayerHint(this._query)
  }

  private manualScroll(delta: 'line-up' | 'line-down' | 'page-up' | 'page-down'): void {
    this.followScroll.noteManualScroll(Date.now())
    const area = this.renderRoot?.querySelector('nuxy-scroll-area') as HTMLElement | null
    const viewport = area?.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement | null
    if (!viewport) return
    const line = this.activeLine?.offsetHeight || 28
    const amount =
      delta === 'line-up'
        ? -line
        : delta === 'line-down'
          ? line
          : delta === 'page-up'
            ? -viewport.clientHeight
            : viewport.clientHeight
    viewport.scrollBy({ top: amount, behavior: REDUCED_MOTION ? 'auto' : 'smooth' })
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.followTick) clearInterval(this.followTick)
    this.followTick = null
    this.controller?.disconnect()
    this.controller = null
  }

  protected updated(): void {
    const idx = this.controller?.activeIndex ?? -1
    if (idx === this.scrolledTo || !this.activeLine) return
    this.scrolledTo = idx
    if (this.followScroll.mode !== 'follow') return
    const area = this.renderRoot?.querySelector('nuxy-scroll-area') as HTMLElement | null
    const viewport = area?.shadowRoot?.querySelector('[part="viewport"]') as HTMLElement | null
    if (viewport && this.activeLine) {
      const lineTop = this.activeLine.offsetTop
      const lineHeight = this.activeLine.offsetHeight || 20
      const top = targetScrollTop(lineTop, lineHeight, viewport.clientHeight)
      viewport.scrollTo({
        top: Math.max(0, top),
        behavior: REDUCED_MOTION ? 'auto' : 'smooth',
      })
      return
    }
    const scroll = (window as any).UI?.smoothScrollIntoViewIfNeeded
    scroll?.(this.activeLine, { block: 'center' })
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const { data, error } = c.state
    const alert = error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing
    if (!data) {
      return html`${alert}<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    const picker = c.state.playerPicker ? this.renderPlayerPicker(data) : nothing
    if (!data.track) {
      return html`${alert}${picker}<nuxy-empty-state
          page
          title=${t('empty.title')}
          message=${t('empty.message')}
        ></nuxy-empty-state>`
    }
    return html`
      ${alert} ${picker} ${this.renderPlayerBar(data)}
      <nuxy-scroll-area
        axis="y"
        style="flex:1;min-height:0;padding-block:var(--space-3)"
        @wheel=${() => this.followScroll.noteManualScroll(Date.now())}
      >
        ${this.renderLyrics(data)}
      </nuxy-scroll-area>
    `
  }

  private renderPlayerPicker(d: LyraState): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const idx = c.state.playerPickerIndex
    return html`<div
      role="listbox"
      style="padding:var(--space-2) var(--space-4);display:flex;flex-direction:column;gap:var(--space-1)"
    >
      <nuxy-text size="sm" variant="muted">${t('actions.players')}</nuxy-text>
      ${d.players.map(
        (p, i) =>
          html`<button
            type="button"
            role="option"
            aria-selected=${i === idx ? 'true' : 'false'}
            style="text-align:start;padding:var(--space-2);border-radius:var(--radius-md);border:none;background:${i ===
            idx
              ? 'var(--surface-raised)'
              : 'transparent'};color:inherit;cursor:pointer"
            @click=${() => void c.selectPlayerSource(p.source)}
          >
            <nuxy-text>${p.name}</nuxy-text>
            <nuxy-text size="sm" variant="muted"
              >${p.kind === 'ha' ? 'Home Assistant' : 'MPRIS'}${p.playing
                ? ` · ${t('status.playing')}`
                : ''}</nuxy-text
            >
          </button>`
      )}
    </div>`
  }

  private renderPlayerBar(d: LyraState): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const track = d.track!
    const pos = c.position === null ? null : c.position - d.offsetMs
    const sub = [track.artist, track.album].filter(Boolean).join(' · ')
    const time =
      pos !== null && track.durationMs ? `${formatTime(pos)} / ${formatTime(track.durationMs)}` : ''
    return html`
      <div
        style="display:flex;gap:var(--space-3);align-items:center;padding:var(--space-3) var(--space-4)"
      >
        ${d.artwork
          ? html`<img
              src=${d.artwork}
              alt=""
              width="56"
              height="56"
              style="border-radius:var(--radius-md);object-fit:cover;flex-shrink:0"
            />`
          : nothing}
        <div style="display:flex;flex-direction:column;gap:var(--space-1);flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:var(--space-2)">
            <nuxy-heading level="3" style="flex:1;min-width:0">${track.title ?? ''}</nuxy-heading>
            ${track.playing
              ? nothing
              : html`<nuxy-tag variant="orange">${t('status.paused')}</nuxy-tag>`}
            ${c.playerName ? html`<nuxy-tag>${c.playerName}</nuxy-tag>` : nothing}
            ${d.source ? html`<nuxy-tag>${t(`source.${d.source}`)}</nuxy-tag>` : nothing}
          </div>
          ${sub ? html`<nuxy-text size="sm" variant="muted">${sub}</nuxy-text>` : nothing}
          ${pos !== null && track.durationMs
            ? html`<nuxy-progress-bar
                size="sm"
                instant
                .value=${pos}
                .max=${track.durationMs}
                label=${time}
              ></nuxy-progress-bar>`
            : nothing}
        </div>
      </div>
    `
  }

  private renderLyrics(d: LyraState): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    if (d.status === 'loading') {
      return html`<nuxy-loading-state message=${t('lyrics.loading')}></nuxy-loading-state>`
    }
    if (d.status === 'plain') {
      return html`${d.plain.map(
        (l) => html`<nuxy-text style=${LINE_BASE + ';color:var(--text-secondary)'}>${l}</nuxy-text>`
      )}`
    }
    if (d.status !== 'synced') {
      return html`<nuxy-empty-state
        title=${t('lyrics.noneTitle')}
        message=${t('lyrics.noneMessage')}
      ></nuxy-empty-state>`
    }
    const active = c.activeIndex
    this.activeLine = null
    return html`${d.lines.map((line, i) => this.renderLine(line, i, active))}`
  }

  private renderLine(line: LyricLine, i: number, active: number): TemplateResult {
    if (!line.text) {
      return html`<div style=${LINE_BASE + ';height:var(--space-3)'}></div>`
    }
    const dist = active < 0 ? 2 : Math.abs(i - active)
    const opacity = dist === 0 ? 1 : dist === 1 ? 0.6 : dist === 2 ? 0.4 : 0.3
    const scale = REDUCED_MOTION ? 1 : dist === 0 ? 1.04 : 1
    if (i !== active) {
      const color = i < active ? 'var(--text-muted)' : 'var(--text-dim)'
      return html`<div
        style=${`${LINE_BASE};color:${color};font-size:var(--font-md);opacity:${opacity};transform:scale(${scale});transform-origin:center left`}
      >
        ${line.text}
      </div>`
    }
    const c = this.controller!
    return html`<div
      ${ref((el) => {
        if (el) this.activeLine = el as HTMLElement
      })}
      style=${`${LINE_BASE};font-size:var(--font-lg);font-weight:var(--font-semibold);opacity:1;transform:scale(${scale});transform-origin:center left`}
    >
      ${line.words.map(
        (w, j) =>
          html`${j ? ' ' : ''}<span style=${`--p:${(c.fill(w) * 100).toFixed(1)}%;${WORD_FILL}`}
              >${w.text}</span
            >`
      )}
    </div>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-lyra': NuxyToolLyraElement
  }
}
