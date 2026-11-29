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
import { COLS, SymbolsController } from './controller.ts'
import type { CategoryInfo, CodepointInfo, IdentifyGrapheme, SymbolItem } from './types.ts'
import { FILTER_IDS } from './utils/categories.ts'
import { emojiImageUrl, isImageEmojiStyle, type EmojiStyle } from './utils/emoji-style.ts'
import { codepointLabel } from './utils/escape.ts'

const GLYPH = 'font-size:28px;line-height:1;display:block;text-align:center'
const GLYPH_IMG =
  'width:28px;height:28px;display:block;object-fit:contain;pointer-events:none;margin:0 auto'
const LABEL =
  'font-size:var(--font-size-xs);line-height:1;display:block;text-align:center;color:var(--text-secondary)'
const BIG = 'font-size:64px;line-height:1.1;text-align:center;padding:var(--space-2) 0'
const BIG_IMG =
  'width:64px;height:64px;margin:var(--space-2) auto;display:block;object-fit:contain;pointer-events:none'
const ROW = 'display:flex;flex-wrap:wrap;gap:var(--space-1);align-items:center'
const MUTED = 'color:var(--text-secondary);font-size:var(--font-size-sm)'
const FILL = 'box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column'
const SCROLL = 'flex:1;min-height:0;overflow:auto'
@customElement('nuxy-tool-symbols')
export class NuxyToolSymbolsElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: SymbolsController | null = null
  private _query = ''
  private formEls = new Map<number, HTMLElement>()
  private lastFormIndex = -1
  /** Characters whose vendor PNG 404'd; fall back to the system glyph. */
  private failedImages = new Set<string>()
  private lastEmojiStyle: EmojiStyle | null = null

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
    this.controller?.setQuery(this._query)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new SymbolsController(() => this.requestUpdate())
    this.controller.connect()
    this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
    this.formEls.clear()
    this.failedImages.clear()
  }

  protected updated(): void {
    const c = this.controller
    if (!c) return
    const i = c.formIndex
    if (i === this.lastFormIndex) return
    this.lastFormIndex = i
    this.formEls.get(i)?.scrollIntoView({ block: 'nearest' })
  }

  private formRef =
    (i: number) =>
    (el: Element | undefined): void => {
      if (el instanceof HTMLElement) this.formEls.set(i, el)
      else this.formEls.delete(i)
    }

  private onImageError = (char: string): void => {
    if (this.failedImages.has(char)) return
    this.failedImages.add(char)
    this.requestUpdate()
  }

  /** System text, or a vendor PNG when the style setting asks for one. */
  private renderGlyph(
    char: string,
    emoji: boolean,
    style: EmojiStyle,
    size: 'cell' | 'big'
  ): TemplateResult {
    const url =
      emoji && isImageEmojiStyle(style) && !this.failedImages.has(char)
        ? emojiImageUrl(char, style)
        : null
    if (!url) {
      return html`<span style=${size === 'big' ? BIG : GLYPH}>${char}</span>`
    }
    return html`<img
      src=${url}
      alt=${char}
      draggable="false"
      style=${size === 'big' ? BIG_IMG : GLYPH_IMG}
      @error=${() => this.onImageError(char)}
    />`
  }

  private renderCell(item: SymbolItem, i: number, active: boolean, c: SymbolsController) {
    return html`<nuxy-grid-item
      square
      ?active=${active}
      title=${item.name || item.uname}
      @click=${() => c.select(i)}
      @dblclick=${() => void c.choose()}
    >
      ${item.label
        ? html`<span style=${LABEL}>${item.label}</span>`
        : this.renderGlyph(item.char, item.emoji, c.state.settings.emojiStyle, 'cell')}
    </nuxy-grid-item>`
  }

  private renderCodepoint(info: CodepointInfo, c: SymbolsController): TemplateResult {
    const t = c.t.t
    return html`<div style="display:flex;flex-direction:column;gap:var(--space-1)">
      <div style=${ROW}>
        <nuxy-tag>${info.hex}</nuxy-tag>
        <span>${info.label ? `[${info.label}] ` : ''}${info.name}</span>
      </div>
      <div style=${MUTED}>
        ${t('detail.category')}: ${info.category} · ${t('detail.block')}: ${info.block} ·
        ${t('detail.script')}: ${info.script}
      </div>
      ${info.invisible
        ? html`<nuxy-tag variant="orange">${t('detail.invisible')}</nuxy-tag>`
        : nothing}
      ${info.looksLike
        ? html`<nuxy-alert variant="warning"
            >${t('detail.looksLike', {
              char: info.looksLike.char,
              name: info.looksLike.name,
              hex: info.looksLike.hex,
            })}</nuxy-alert
          >`
        : nothing}
    </div>`
  }

  private renderForms(c: SymbolsController): TemplateResult {
    const forms = c.forms
    const active = c.formIndex
    return html`<nuxy-list active-index=${active}>
      ${forms.map(
        (f, i) =>
          html`<nuxy-list-item ?active=${i === active} ${ref(this.formRef(i))}>
            <nuxy-list-item-body>
              <nuxy-list-item-text>${f.value}</nuxy-list-item-text>
              <nuxy-list-item-meta>${c.t.t(`form.${f.id}`)}</nuxy-list-item-meta>
            </nuxy-list-item-body>
          </nuxy-list-item>`
      )}
    </nuxy-list>`
  }

  /** Glyph + name stay put; escape forms scroll underneath (Ctrl+↑↓). */
  private renderDetail(c: SymbolsController): TemplateResult {
    const t = c.t.t
    const item = c.selected
    if (!item) return html``
    const g: IdentifyGrapheme | null = c.grapheme
    const name = g?.name ?? item.name ?? item.uname
    return html`<div style="${FILL};padding:0">
      <div
        style="flex-shrink:0;padding:var(--space-3);padding-bottom:var(--space-2);border-bottom:1px solid var(--border-color)"
      >
        ${item.label
          ? html`<div style=${BIG}>${item.label}</div>`
          : this.renderGlyph(item.char, item.emoji, c.state.settings.emojiStyle, 'big')}
        <nuxy-heading level="3">${name || codepointLabel(item.char)}</nuxy-heading>
        <div style="${ROW};margin-top:var(--space-2)">
          <nuxy-tag>${codepointLabel(item.char)}</nuxy-tag>
          <nuxy-tag variant="blue">${t(`section.${item.section}`)}</nuxy-tag>
          ${g && g.kind !== 'char' ? html`<nuxy-tag>${t(`kind.${g.kind}`)}</nuxy-tag>` : nothing}
          ${item.favourite ? html`<nuxy-tag variant="orange">★</nuxy-tag>` : nothing}
          ${item.codes.map((code) => html`<nuxy-tag>:${code}:</nuxy-tag>`)}
        </div>
        ${item.uname && !g
          ? html`<div style="${MUTED};margin-top:var(--space-1)">${item.uname}</div>`
          : nothing}
        ${item.tone
          ? html`<div style="${MUTED};margin-top:var(--space-1)">
              ${t('detail.tone', { tone: t(`tone.${c.state.settings.skinTone}`) })}
            </div>`
          : nothing}
      </div>
      <div style="${SCROLL};padding:var(--space-3);padding-top:var(--space-2)">
        ${g ? g.codepoints.map((info) => this.renderCodepoint(info, c)) : nothing}
        ${this.renderForms(c)}
      </div>
    </div>`
  }

  private categoryLabel(c: SymbolsController, cat: CategoryInfo): string {
    if (cat.id === 'favourites') return c.t.t('section.favourite')
    if (cat.id === 'recents') return c.t.t('section.recent')
    return c.t.t(`category.${cat.id}`)
  }

  /**
   * Same list as Settings/Agent Usage: compact rows, active-index scroll +
   * lookahead. The rail narrows when the grid is focused (labels clip); the
   * wrapper is the scroll parent (`overflow-y: auto`), not `overflow: hidden`.
   */
  private renderCategories(c: SymbolsController): TemplateResult {
    const cats = c.categories
    const active = c.categoryIndex
    const focused = c.state.focus === 'categories' && !c.state.query.trim()
    const width = focused ? '12rem' : '3.75rem'
    return html`<div
      style="box-sizing:border-box;height:100%;min-height:0;flex:0 0 auto;width:${width};transition:width var(--motion-transform-duration) var(--motion-ease-standard);overflow-x:hidden;overflow-y:auto;border-right:1px solid var(--border-color)"
    >
      <nuxy-list
        compact
        active-index=${focused && c.state.listFocused ? active : -1}
        current-index=${active}
        aria-label=${c.t.t('actions.categories')}
      >
        ${cats.map((cat, i) => {
          const label = this.categoryLabel(c, cat)
          return html`<nuxy-list-item
            ?active=${focused && c.state.listFocused && i === active}
            title=${label}
            @click=${() => {
              c.selectCategory(i)
              c.enterGrid()
            }}
          >
            <nuxy-list-item-body>
              <nuxy-list-item-text>${cat.icon} ${label}</nuxy-list-item-text>
            </nuxy-list-item-body>
          </nuxy-list-item>`
        })}
      </nuxy-list>
    </div>`
  }

  private renderGrid(c: SymbolsController): TemplateResult {
    const t = c.t.t
    const res = c.state.response!
    const items = c.items
    const index = Math.min(c.state.selectedIndex, Math.max(items.length - 1, 0))
    const gridActive = c.state.listFocused && (c.state.focus === 'grid' || !!c.state.query.trim())
    return html`<div style="${FILL};padding:var(--space-2)">
      ${res.filter
        ? html`<nuxy-section-header label=${t(`category.${res.filter}`)}></nuxy-section-header>`
        : nothing}
      <div style=${SCROLL}>
        <nuxy-grid cols=${String(COLS)} gap="4" active-index=${gridActive ? index : -1}>
          ${items.map((item, i) => this.renderCell(item, i, gridActive && i === index, c))}
        </nuxy-grid>
        ${res.truncated
          ? html`<div style=${MUTED}>${t('empty.truncated', { count: items.length })}</div>`
          : nothing}
      </div>
    </div>`
  }

  private renderBrowse(
    c: SymbolsController,
    notice: TemplateResult | typeof nothing
  ): TemplateResult {
    const showSidebar = !c.state.query.trim() && c.categories.length > 0
    const panels = html`<nuxy-two-panel min-scale="1/3" default-position="3/5">
      <div slot="left" style=${FILL}>${this.renderGrid(c)}</div>
      <div slot="right" style=${FILL}>${this.renderDetail(c)}</div>
    </nuxy-two-panel>`

    if (!showSidebar) {
      return html`${notice}${panels}`
    }

    return html`${notice}
      <div style="${FILL};flex-direction:row;min-height:0">
        ${this.renderCategories(c)}
        <div style="${FILL};flex:1;min-width:0">${panels}</div>
      </div>`
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const style = c.state.settings.emojiStyle
    if (style !== this.lastEmojiStyle) {
      this.lastEmojiStyle = style
      this.failedImages.clear()
    }
    const t = c.t.t
    this.style.direction = c.t.dir
    const notice = c.state.notice
      ? html`<nuxy-alert variant="warning">${c.state.notice}</nuxy-alert>`
      : nothing
    const res = c.state.response
    if (!res) return html`${notice}`
    if (res.mode === 'badFilter') {
      return html`${notice}<nuxy-empty-state
          title=${t('empty.badFilter')}
          message=${t('empty.filters', { filters: FILTER_IDS.map((f) => `@${f}`).join(' ') })}
        ></nuxy-empty-state>`
    }
    if (res.mode === 'identify') {
      const items = c.items
      if (items.length === 0) {
        return html`${notice}<nuxy-empty-state
            title=${t('empty.title')}
            message=${t('empty.message')}
          ></nuxy-empty-state>`
      }
      const index = Math.min(c.state.selectedIndex, items.length - 1)
      return html`
        ${notice}
        <nuxy-two-panel min-scale="1/3" default-position="3/5">
          <div slot="left" style="${FILL};padding:var(--space-2);overflow:auto">
            <nuxy-grid
              cols=${String(COLS)}
              gap="4"
              active-index=${c.state.listFocused ? index : -1}
            >
              ${items.map((item, i) =>
                this.renderCell(item, i, c.state.listFocused && i === index, c)
              )}
            </nuxy-grid>
          </div>
          <div slot="right" style=${FILL}>${this.renderDetail(c)}</div>
        </nuxy-two-panel>
      `
    }
    if (c.items.length === 0) {
      return html`${notice}<nuxy-empty-state
          title=${t('empty.title')}
          message=${t('empty.message')}
        ></nuxy-empty-state>`
    }

    return this.renderBrowse(c, notice)
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-symbols': NuxyToolSymbolsElement
  }
}
